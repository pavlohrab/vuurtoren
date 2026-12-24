/** The voice of the device, in the word of the device: "your phone's Dutch voice". */
export const ownVoice = (): string =>
  window.matchMedia?.("(hover: hover) and (pointer: fine)").matches
    ? "your computer's Dutch voice"
    : "your phone's Dutch voice";
