export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA channels, length width*height*4, integers 0..255. */
  data: number[];
}

export type Transform = (image: RgbaImage) => RgbaImage | Promise<RgbaImage>;

export interface PipelineOptions {
  transform: Transform;
  concurrency?: number;
  maxQueue?: number;
}

export interface JobResult {
  id: number;
  image: RgbaImage;
}

export function validateImage(_image: RgbaImage): void {
  throw new Error("Not implemented: validateImage");
}

export function invert(_image: RgbaImage): RgbaImage {
  throw new Error("Not implemented: invert");
}

export function grayscale(_image: RgbaImage): RgbaImage {
  throw new Error("Not implemented: grayscale");
}

export class ImagePipeline {
  constructor(_options: PipelineOptions) {
    throw new Error("Not implemented: ImagePipeline");
  }

  submit(_image: RgbaImage): Promise<JobResult> {
    throw new Error("Not implemented: submit");
  }

  getPendingCount(): number {
    throw new Error("Not implemented: getPendingCount");
  }

  async close(): Promise<void> {
    throw new Error("Not implemented: close");
  }
}
