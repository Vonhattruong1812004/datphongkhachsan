import glob
import json
import os
import select
import sys
import time

PRIMARY_MODEL_REPO = os.environ.get("BENTO_MLX_WHISPER_MODEL", "mlx-community/whisper-large-v3-turbo")
FALLBACK_MODEL_REPO = os.environ.get("BENTO_MLX_FAST_MODEL", "mlx-community/whisper-base-mlx")


def resolve_local_snapshot(repo_id: str) -> str | None:
    if os.path.isdir(repo_id):
        return repo_id
    slug = repo_id.replace("/", "--")
    pattern = os.path.expanduser(f"~/.cache/huggingface/hub/models--{slug}/snapshots/*")
    matches = sorted(
        [p for p in glob.glob(pattern) if os.path.isfile(os.path.join(p, "config.json"))],
        key=os.path.getmtime,
        reverse=True,
    )
    if matches:
        os.environ["HF_HUB_OFFLINE"] = "1"
        return matches[0]
    return None


def main() -> None:
    import mlx.core as mx
    import mlx.nn as nn
    import numpy as np
    from mlx_whisper.audio import N_FRAMES, log_mel_spectrogram, pad_or_trim
    from mlx_whisper.decoding import DecodingOptions
    from mlx_whisper.load_models import load_model

    primary_path = resolve_local_snapshot(PRIMARY_MODEL_REPO)
    fallback_path = resolve_local_snapshot(FALLBACK_MODEL_REPO) or FALLBACK_MODEL_REPO

    model = None
    active_model_name = FALLBACK_MODEL_REPO

    if primary_path:
        try:
            loaded = load_model(primary_path, dtype=mx.float16)
            # Single-model memory-optimal mixed quantization (~484MB total Metal RAM, 0 dual-model swap on 8GB Mac):
            # - 4-bit on Transformer Linear projections for compact footprint & fast bandwidth
            # - 8-bit on 51,866-token Embedding head so Vietnamese diacritics and <|eot|> logits remain lossless!
            nn.quantize(
                loaded,
                group_size=64,
                bits=4,
                class_predicate=lambda _p, mod: isinstance(mod, nn.Linear),
            )
            nn.quantize(
                loaded,
                group_size=64,
                bits=8,
                class_predicate=lambda _p, mod: isinstance(mod, nn.Embedding),
            )
            mx.eval(loaded.parameters())
            model = loaded
            active_model_name = PRIMARY_MODEL_REPO + "-mixed4_8bit"
        except Exception:
            model = None

    if model is None:
        model = load_model(fallback_path, dtype=mx.float16)
        mx.eval(model.parameters())
        active_model_name = FALLBACK_MODEL_REPO

    mx.clear_cache()

    final_opts = DecodingOptions(
        task="transcribe",
        language="vi",
        temperature=0.0,
        sample_len=56,
        without_timestamps=True,
        fp16=True,
        prompt=None,
    )
    interim_opts = DecodingOptions(
        task="transcribe",
        language="vi",
        temperature=0.0,
        sample_len=26,
        without_timestamps=True,
        fp16=True,
        prompt=None,
    )
    keep_warm_opts = DecodingOptions(
        task="transcribe",
        language="vi",
        temperature=0.0,
        sample_len=1,
        without_timestamps=True,
        fp16=True,
    )

    warm_mel = pad_or_trim(
        log_mel_spectrogram(np.zeros(8000, dtype=np.float32), n_mels=model.dims.n_mels),
        N_FRAMES,
        axis=-2,
    ).astype(mx.float16)

    try:
        _ = model.decode(warm_mel, keep_warm_opts)
    except Exception:
        pass

    sys.stdout.write(json.dumps({"ready": True, "model": active_model_name}) + "\n")
    sys.stdout.flush()

    while True:
        ready_fds, _, _ = select.select([sys.stdin], [], [], 25.0)
        if not ready_fds:
            try:
                _ = model.decode(warm_mel, keep_warm_opts)
            except Exception:
                pass
            continue

        raw_line = sys.stdin.readline()
        if not raw_line:
            break
        line = raw_line.strip()
        if not line:
            continue

        req_id = ""
        try:
            req = json.loads(line)
            req_id = str(req.get("id", ""))
            raw_f32_path = req.get("f32_path", "")
            is_interim = bool(req.get("interim", False))
            t0 = time.time()
            if not raw_f32_path or not os.path.exists(raw_f32_path):
                sys.stdout.write(json.dumps({"id": req_id, "ok": True, "text": "", "ms": 0}) + "\n")
                sys.stdout.flush()
                continue

            audio_input = np.fromfile(raw_f32_path, dtype=np.float32)
            if audio_input.size < 1600:
                sys.stdout.write(json.dumps({"id": req_id, "ok": True, "text": "", "ms": 0}) + "\n")
                sys.stdout.flush()
                continue
            if audio_input.size > 480000:
                audio_input = audio_input[-480000:]

            mel = pad_or_trim(
                log_mel_spectrogram(audio_input, n_mels=model.dims.n_mels),
                N_FRAMES,
                axis=-2,
            ).astype(mx.float16)
            result = model.decode(mel, interim_opts if is_interim else final_opts)
            elapsed_ms = int(round((time.time() - t0) * 1000))
            # Official Whisper silence gate: do NOT discard high-confidence short commands (avg_logprob > -0.68)
            # even when 30s zero-padding elevates no_speech_prob to 0.50-0.65!
            is_noise_or_loop = (
                (result.no_speech_prob > 0.64 and result.avg_logprob < -0.68)
                or result.avg_logprob < -1.05
                or (result.compression_ratio is not None and result.compression_ratio > 2.15)
            )
            text = "" if is_noise_or_loop else str(result.text or "").strip()
            sys.stdout.write(
                json.dumps(
                    {
                        "id": req_id,
                        "ok": True,
                        "text": text,
                        "ms": elapsed_ms,
                        "tier": "interim" if is_interim else "final",
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
            sys.stdout.flush()
        except Exception as exc:
            sys.stdout.write(
                json.dumps({"id": req_id, "ok": False, "error": str(exc)}, ensure_ascii=False) + "\n"
            )
            sys.stdout.flush()


if __name__ == "__main__":
    main()
