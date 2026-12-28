import type { IShowProfile } from "../../shared/types";

export class AudioProcessor {
  buildFilterGraph(profile: IShowProfile): string {
    const chain = profile.audio.chainOrder;
    const filters: string[] = [];

    let inputLabel = "0:a";
    let step = 0;

    for (const module of chain) {
      step += 1;
      const outputLabel = `s${step}`;

      if (module === "trim" && profile.audio.trim.enabled) {
        const { start, end } = profile.audio.trim;
        filters.push(
          `[${inputLabel}]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[${outputLabel}]`
        );
      }

      if (module === "eq" && profile.audio.eq.enabled) {
        const { frequency, q, gain } = profile.audio.eq.settings;
        filters.push(
          `[${inputLabel}]equalizer=f=${frequency}:width_type=q:width=${q}:g=${gain}[${outputLabel}]`
        );
      }

      if (module === "comp" && profile.audio.compression.enabled) {
        const { threshold, ratio, attack, release } = profile.audio.compression;
        filters.push(
          `[${inputLabel}]acompressor=threshold=${threshold}dB:ratio=${ratio}:attack=${attack}:release=${release}[${outputLabel}]`
        );
      }

      if (module === "norm" && profile.audio.normalization.enabled) {
        const { targetLufs, truePeak, lra } = profile.audio.normalization;
        filters.push(
          `[${inputLabel}]loudnorm=I=${targetLufs}:TP=${truePeak}:LRA=${lra}[${outputLabel}]`
        );
      }

      if (filters.length > 0) {
        inputLabel = outputLabel;
      } else {
        step -= 1;
      }
    }

    const finalLabel = inputLabel === "0:a" ? "0:a" : inputLabel;
    if (filters.length === 0) {
      return `[${finalLabel}]anull[out]`;
    }

    return `${filters.join(";")};[${finalLabel}]anull[out]`;
  }
}
