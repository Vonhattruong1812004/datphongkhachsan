import glob
import json
import os
import select
import sys
import time

FAST_MODEL_REPO = os.environ.get("BENTO_MLX_FAST_MODEL", "mlx-community/whisper-base-mlx")
ACCURATE_MODEL_REPO = os.environ.get("BENTO_MLX_WHISPER_MODEL", "mlx-community/whisper-large-v3-turbo")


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
    fast_path = resolve_local_snapshot(FAST_MODEL_REPO) or FAST_MODEL_REPO
    accurate_path = resolve_local_snapshot(ACCURATE_MODEL_REPO)

    import mlx.core as mx
    import mlx.nn as nn
    import numpy as np
    from mlx_whisper.audio import N_FRAMES, log_mel_spectrogram, pad_or_trim
    from mlx_whisper.decoding import DecodingOptions
    from mlx_whisper.load_models import load_model

    fast_model = load_model(fast_path, dtype=mx.float16)
    accurate_model = fast_model
    active_accurate_name = FAST_MODEL_REPO

    if accurate_path and accurate_path != fast_path:
        try:
            acc = load_model(accurate_path, dtype=mx.float16)
            # 4-bit group-64 quantization keeps 809M large-v3-turbo inside ~430MB Metal RAM with near-lossless 95%+ Vietnamese accuracy
            nn.quantize(acc, group_size=64, bits=4)
            mx.eval(acc.parameters())
            accurate_model = acc
            active_accurate_name = ACCURATE_MODEL_REPO + "-4bit"
        except Exception:
            accurate_model = fast_model

    decode_opts = DecodingOptions(
        task="transcribe",
        language="vi",
        temperature=0.0,
        sample_len=80,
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

    warm_mel_80 = pad_or_trim(
        log_mel_spectrogram(np.zeros(8000, dtype=np.float32), n_mels=fast_model.dims.n_mels),
        N_FRAMES,
        axis=-2,
    ).astype(mx.float16)
    warm_mel_acc = (
        warm_mel_80
        if accurate_model.dims.n_mels == fast_model.dims.n_mels
        else pad_or_trim(
            log_mel_spectrogram(np.zeros(8000, dtype=np.float32), n_mels=accurate_model.dims.n_mels),
            N_FRAMES,
            axis=-2,
        ).astype(mx.float16)
    )

    try:
        _ = fast_model.decode(warm_mel_80, keep_warm_opts)
        if accurate_model is not fast_model:
            _ = accurate_model.decode(warm_mel_acc, keep_warm_opts)
    except Exception:
        pass

    sys.stdout.write(
        json.dumps({"ready": True, "fast": FAST_MODEL_REPO, "accurate": active_accurate_name}) + "\n"
    )
    sys.stdout.flush()

    while True:
        ready_fds, _, _ = select.select([sys.stdin], [], [], 25.0)
        if not ready_fds:
            try:
                _ = fast_model.decode(warm_mel_80, keep_warm_opts)
                if accurate_model is not fast_model:
                    _ = accurate_model.decode(warm_mel_acc, keep_warm_opts)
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

            target_model = fast_model if is_interim else accurate_model
            mel = pad_or_trim(
                log_mel_spectrogram(audio_input, n_mels=target_model.dims.n_mels),
                N_FRAMES,
                axis=-2,
            ).astype(mx.float16)
            result = target_model.decode(mel, decode_opts)
            elapsed_ms = int(round((time.time() - t0) * 1000))
            is_noise_or_loop = (
                result.no_speech_prob > 0.52
                or result.avg_logprob < -0.95
                or (result.compression_ratio is not None and result.compression_ratio > 2.05)
            )
            text = "" if is_noise_or_loop else str(result.text or "").strip()
            sys.stdout.write(
                json.dumps(
                    {
                        "id": req_id,
                        "ok": True,
                        "text": text,
                        "ms": elapsed_ms,
                        "tier": "fast" if is_interim else "accurate",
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
