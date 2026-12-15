// Prepares phone photos for the site: honors EXIF rotation, crops where a crop is set, scales the long
// edge to 1600 px (covers to 1200 px) and writes WebP. Originals stay outside the repo.
//   PHOTOS_SRC="C:/path/to/photos" node tools/build_photos.mjs
// sharp ships with @gltf-transform/cli (already a dev dependency), so nothing new is installed.
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.PHOTOS_SRC || "C:/Users/thorn/OneDrive - stevens.edu/videos";
// The ENGR 122 final presentation's images (unzip the .pptx; this is its ppt/media folder). Only renders and
// photos are used: the code screenshots (image6, image8, image9) and the title slide's names stay out.
const SLIDES = process.env.SLIDES_SRC || "C:/Users/thorn/AppData/Local/Temp/claude/s/481010504512/scratchpad/inventory/pptx/ppt/media";
const out = (rel) => resolve(here, "..", rel);

// crop: [left, top, width, height] as fractions of the rotated photo; aspect: target width/height for covers.
const JOBS = [
  // NASA Student Launch gallery (images/<slug>/ is scanned by the site plugin)
  { src: "IMG_0949.jpeg", to: "images/nasa-student-launch/avionics-bay.webp", crop: [0.12, 0.06, 0.8, 0.8] },
  { src: "IMG_0946.jpeg", to: "images/nasa-student-launch/soldering.webp" },
  { src: "IMG_4067.jpg", to: "images/nasa-student-launch/coupler-fit.webp", crop: [0, 0.08, 1, 0.75] },
  { src: "IMG_4072.jpg", to: "images/nasa-student-launch/subscale-airframe.webp", crop: [0, 0.0, 1, 0.92] },
  { src: "IMG_4092.jpg", to: "images/nasa-student-launch/launch-day-van.webp" },
  { src: "IMG_4160.JPG", to: "images/nasa-student-launch/launch-team.webp" },
  { src: "Screenshot 2026-11-12 114946.PNG", to: "images/nasa-student-launch/pdr-presentation.webp", crop: [0.3, 0.12, 0.62, 0.72] },
  { src: "IMG_3692.WEBP", to: "images/nasa-student-launch/pdr-team.webp" },
  { src: "IMG_4211.JPG", to: "images/nasa-student-launch/poster.webp" },
  // Covers for the work index (images/covers/ is not a gallery)
  { src: "IMG_0949.jpeg", to: "images/covers/nasa-student-launch.webp", crop: [0.04, 0.04, 0.92, 0.74], long: 1400 },
  // About page portrait and field photo
  { src: "IMG_4572.jpg", to: "images/about/xc.webp", long: 1400 },
  { src: "IMG_4340.JPG", to: "images/about/headshot.webp", long: 1200 },
  // Robot Arena, from the slides. trim: cut the empty background, then pad evenly (6%) in the render's own color.
  { dir: SLIDES, src: "image3.png", to: "images/robot-arena/design-1.webp", trim: true, long: 1200 },
  { dir: SLIDES, src: "image5.png", to: "images/robot-arena/design-2.webp", trim: true, long: 1200 },
  { dir: SLIDES, src: "image14.png", to: "images/robot-arena/design-3.webp", trim: true, long: 1200 },
  { dir: SLIDES, src: "image11.png", to: "images/robot-arena/final-cad.webp", trim: true, long: 1200 },
  { dir: SLIDES, src: "image15.png", to: "images/robot-arena/exploded.webp", trim: true, long: 1200 },
  { dir: SLIDES, src: "image16.png", to: "images/robot-arena/side-view.webp", trim: true, long: 1200 },
  { dir: SLIDES, src: "image18.jpg", to: "images/robot-arena/perfboard.webp", long: 1400 },
  { dir: SLIDES, src: "image10.png", to: "images/robot-arena/arena.webp" },
];

for (const j of JOBS) {
  const input = sharp(join(j.dir || SRC, j.src)).rotate(); // apply EXIF orientation
  const buf = await input.toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = buf.info;
  let img = sharp(buf.data);
  if (j.crop) {
    const [l, t, w, h] = j.crop;
    img = img.extract({ left: Math.round(l * W), top: Math.round(t * H), width: Math.round(w * W), height: Math.round(h * H) });
  }
  if (j.trim) {
    const { data, info } = await img.clone().raw().toBuffer({ resolveWithObject: true });
    const c = info.channels;
    // Transparent renders sit on the site surface color (#111317); opaque ones keep their own background.
    const clear = c === 4 && data[3] < 16;
    const background = clear ? { r: 17, g: 19, b: 23, alpha: 1 } : { r: data[0], g: data[1], b: data[2], alpha: 1 };
    const t = await img.trim({ threshold: 14 }).toBuffer({ resolveWithObject: true });
    const pad = Math.round(Math.max(t.info.width, t.info.height) * 0.06);
    img = sharp(await sharp(t.data).extend({ top: pad, bottom: pad, left: pad, right: pad, background }).flatten({ background }).toBuffer());
  }
  const long = j.long || 1600;
  img = img.resize({ width: long, height: long, fit: "inside", withoutEnlargement: true });
  mkdirSync(dirname(out(j.to)), { recursive: true });
  const info = await img.webp({ quality: 78, effort: 6 }).toFile(out(j.to));
  console.log(`${j.to}  ${info.width}x${info.height}  ${(info.size / 1024).toFixed(0)} kB`);
}
