/**
 * Local voice recording for Spreken practice: MediaRecorder into memory only. The audio is never
 * stored or uploaded; the caller makes an object URL for playback and revokes it.
 */

export function recordingSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

export interface Recording {
  /** Stop and get the audio (also releases the microphone). */
  stop(): Promise<Blob>;
}

/**
 * What to tell the learner when the microphone could not start: a refusal (the Android
 * permission prompt or the browser's) says where to allow it; anything else, that there is none.
 */
export function micErrorText(e: unknown): string {
  const name = e instanceof Error || e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Vuurtoren may not use the microphone. To record, allow it in your device's settings (on Android: Apps → Vuurtoren → Permissions → Microphone), then start the next question. Answer aloud anyway; nothing is recorded.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No microphone was found. Answer aloud anyway; nothing is recorded.";
  }
  return "The microphone is not available. Answer aloud anyway; nothing is recorded.";
}

/** Ask for the microphone and start recording. Rejects when access is denied. */
export async function startRecording(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  const chunks: Blob[] = [];
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.start();
  } catch (e) {
    release();
    throw e;
  }
  return {
    stop: () =>
      new Promise<Blob>((resolve) => {
        rec.onstop = () => {
          release();
          resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
        };
        if (rec.state !== "inactive") rec.stop();
        else rec.onstop?.(new Event("stop"));
      }),
  };
}
