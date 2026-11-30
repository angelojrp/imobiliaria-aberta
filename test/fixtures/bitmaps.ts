import jpeg from "jpeg-js";
import pngjs from "pngjs";

/** JPEG com um degradê, no tamanho pedido (sem metadados, como o jpeg-js grava). */
export function gradientJpeg(width: number, height: number): Buffer {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = Math.round((255 * x) / width);
      data[i + 1] = Math.round((255 * y) / height);
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  return jpeg.encode({ width, height, data }, 90).data;
}

/** PNG de uma cor só, com a transparência pedida (0 a 255). */
export function solidPng(width: number, height: number, rgba: [number, number, number, number]) {
  const png = new pngjs.PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set(rgba, i);
  return pngjs.PNG.sync.write(png);
}
