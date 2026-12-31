import type { SkippedContent } from "./svgProcessor.js";

export type SvgWarning = {
  /** Stable, for code: the name of the count in `SkippedContent`. */
  code: keyof SkippedContent;
  /** A sentence or two for a person. */
  message: string;
};

const count = (n: number, one: string, many: string): string =>
  n === 1 ? `1 ${one}` : `${n} ${many}`;

/** `analysis.skipped` in words, one warning for each kind of content. */
export function describeSkipped(skipped: SkippedContent): SvgWarning[] {
  const n = skipped;
  const messages: Record<keyof SkippedContent, string | false> = {
    strokes:
      n.strokes > 0 &&
      `${count(n.strokes, "stroke was", "strokes were")} left out. Convert strokes to paths to print them.`,
    text:
      n.text > 0 &&
      `${count(n.text, "piece of text was", "pieces of text were")} left out. Convert text to paths to print it.`,
    images:
      n.images > 0 &&
      `${count(n.images, "image was", "images were")} left out. Only vector shapes can be printed.`,
    gradients:
      n.gradients > 0 &&
      `${count(n.gradients, "gradient prints", "gradients print")} in a single color, the first one in the gradient.`,
    patterns:
      n.patterns > 0 &&
      `${count(n.patterns, "pattern fill was", "pattern fills were")} left out.`,
    hidden:
      n.hidden > 0 &&
      `${count(n.hidden, "hidden shape was", "hidden shapes were")} left out.`,
    clipPaths:
      n.clipPaths > 0 &&
      `${count(n.clipPaths, "clip path was", "clip paths were")} ignored, so the shapes under ${n.clipPaths === 1 ? "it" : "them"} print in full.`,
    masks:
      n.masks > 0 &&
      `${count(n.masks, "mask was", "masks were")} ignored, so the shapes under ${n.masks === 1 ? "it" : "them"} print in full.`,
    translucent:
      n.translucent.length > 0 &&
      `See-through colors print solid: ${n.translucent.join(", ")}.`,
  };
  return (Object.keys(messages) as SvgWarning["code"][]).flatMap((code) => {
    const message = messages[code];
    return message ? [{ code, message }] : [];
  });
}
