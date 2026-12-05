import type { Express } from "express";
import path from "node:path";
import { roomImageSource } from "../shared/media/room-images";
import {
  formatVietnameseAddress,
  formatVietnameseHotelName,
  formatVietnameseLocation
} from "../shared/utils/vi-location";

export function configureViews(app: Express) {
  app.locals.roomImageSource = roomImageSource;
  app.locals.viLoc = formatVietnameseLocation;
  app.locals.viHotel = formatVietnameseHotelName;
  app.locals.viAddress = formatVietnameseAddress;
  app.set("view engine", "ejs");
  app.set("views", path.resolve(process.cwd(), "src/views"));
}
