/**
 * Read an image file as a compressed data URL (JPEG/PNG/WebP), scaled so the
 * longest side is at most `maxSide` px. Keeps uploads small enough to send as
 * JSON; the backend turns the data URL into a real file under /media/.
 */
export async function fileToDataUrl(
  file: File,
  maxSide = 1600,
  quality = 0.85
): Promise<string> {
  const original = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not read file"));
    r.readAsDataURL(file);
  });

  // SVG / GIF: keep as-is (canvas would flatten them)
  if (/^data:image\/(svg\+xml|gif)/.test(original)) return original;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Bad image"));
      i.src = original;
    });
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    if (scale === 1 && file.size < 1_500_000) return original;

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return original;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const type = file.type === "image/png" ? "image/png" : "image/jpeg";
    return canvas.toDataURL(type, quality);
  } catch {
    return original;
  }
}
