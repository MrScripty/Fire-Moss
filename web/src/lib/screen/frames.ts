/** Takes still pictures of a video stream. */
const MAX_WIDTH = 1600;
const QUALITY = 0.6;

export class FrameGrabber {
  #video: HTMLVideoElement;
  #canvas = document.createElement('canvas');

  constructor(stream: MediaStream) {
    this.#video = document.createElement('video');
    this.#video.muted = true;
    this.#video.srcObject = new MediaStream(stream.getVideoTracks());
    this.#video.play().catch((error) => console.warn('Could not read the screen', error));
  }

  /** Null until the stream has produced a picture. */
  async grab(): Promise<Uint8Array | null> {
    const { videoWidth, videoHeight } = this.#video;
    if (videoWidth === 0) return null;
    const scale = Math.min(1, MAX_WIDTH / videoWidth);
    this.#canvas.width = Math.round(videoWidth * scale);
    this.#canvas.height = Math.round(videoHeight * scale);
    const context = this.#canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(this.#video, 0, 0, this.#canvas.width, this.#canvas.height);
    const file = await new Promise<Blob | null>((resolve) =>
      this.#canvas.toBlob(resolve, 'image/jpeg', QUALITY),
    );
    return file && new Uint8Array(await file.arrayBuffer());
  }

  stop(): void {
    this.#video.srcObject = null;
  }
}
