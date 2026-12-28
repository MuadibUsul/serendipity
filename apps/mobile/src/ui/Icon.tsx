import Svg, { Circle, Path } from "react-native-svg";

/** A rounded rectangle as a path (shape x/y props are deprecated in react-native-svg). */
function box(x: number, y: number, w: number, h: number, r: number): string {
  return `M${String(x + r)} ${String(y)}h${String(w - 2 * r)}a${String(r)} ${String(r)} 0 0 1 ${String(r)} ${String(r)}v${String(h - 2 * r)}a${String(r)} ${String(r)} 0 0 1 ${String(-r)} ${String(r)}h${String(-(w - 2 * r))}a${String(r)} ${String(r)} 0 0 1 ${String(-r)} ${String(-r)}v${String(-(h - 2 * r))}a${String(r)} ${String(r)} 0 0 1 ${String(r)} ${String(-r)}z`;
}

export const ICONS = [
  "ai",
  "dates",
  "relationships",
  "me",
  "mic",
  "bell",
  "lock",
  "shield",
  "keyboard",
  "back",
  "send",
  "card",
  "check",
  "close",
  "sparkles",
  "wallet",
  "qr",
  "sun",
  "moon",
  "heart",
  "warning",
  "swap",
  "refresh",
  "chevronRight",
  "edit",
  "download",
  "trash",
  "more",
] as const;
export type IconName = (typeof ICONS)[number];

/** Thin, even line icons (1.6 pt on a 24 pt grid). Decorative: the label next to them names the control. */
export function Icon({
  name,
  color,
  size = 24,
}: {
  readonly name: IconName;
  readonly color: string;
  readonly size?: number;
}) {
  const line = {
    stroke: color,
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {name === "ai" || name === "sparkles" ? (
        <>
          <Path d="M12 3.5l1.7 4.6 4.6 1.7-4.6 1.7L12 16.1l-1.7-4.6-4.6-1.7 4.6-1.7z" {...line} />
          <Path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" {...line} />
        </>
      ) : null}
      {name === "dates" ? (
        <>
          <Path d={box(3.5, 5, 17, 15.5, 4)} {...line} />
          <Path d="M3.5 10h17M8 3v4M16 3v4" {...line} />
          <Circle cx={12} cy={15} r={1.2} fill={color} />
        </>
      ) : null}
      {name === "relationships" ? (
        <>
          <Circle cx={9} cy={12} r={5.5} {...line} />
          <Circle cx={15} cy={12} r={5.5} {...line} />
        </>
      ) : null}
      {name === "me" ? (
        <>
          <Circle cx={12} cy={8.5} r={3.8} {...line} />
          <Path d="M4.5 20c1.3-3.6 4.2-5.4 7.5-5.4s6.2 1.8 7.5 5.4" {...line} />
        </>
      ) : null}
      {name === "mic" ? (
        <>
          <Path d={box(9, 3, 6, 11.5, 3)} {...line} />
          <Path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3" {...line} />
        </>
      ) : null}
      {name === "bell" ? (
        <>
          <Path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 1.5h-15z" {...line} />
          <Path d="M10 20.5a2.2 2.2 0 004 0" {...line} />
        </>
      ) : null}
      {name === "lock" ? (
        <>
          <Path d={box(5, 10.5, 14, 10, 3)} {...line} />
          <Path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5" {...line} />
        </>
      ) : null}
      {name === "keyboard" ? (
        <>
          <Path d={box(3, 6, 18, 12, 3)} {...line} />
          <Path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8" {...line} />
        </>
      ) : null}
      {name === "shield" ? (
        <Path d="M12 3.5l7 2.6v5.4c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6.1z" {...line} />
      ) : null}
      {name === "back" ? <Path d="M15 5l-7 7 7 7" {...line} /> : null}
      {name === "chevronRight" ? <Path d="M9 6l6 6-6 6" {...line} /> : null}
      {name === "send" ? <Path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" {...line} /> : null}
      {name === "card" ? (
        <>
          <Path d={box(5, 3.5, 14, 17, 3)} {...line} />
          <Path d="M9 10h6M9 14h4" {...line} />
        </>
      ) : null}
      {name === "check" ? <Path d="M5 12.5l4.5 4.5L19 7.5" {...line} /> : null}
      {name === "close" ? <Path d="M6 6l12 12M18 6L6 18" {...line} /> : null}
      {name === "wallet" ? (
        <>
          <Path d={box(3.5, 6, 17, 13, 3)} {...line} />
          <Path d="M15 12.5h5.5M16 12.5h.01" {...line} />
        </>
      ) : null}
      {name === "qr" ? (
        <>
          <Path d={box(4, 4, 6.5, 6.5, 1.5)} {...line} />
          <Path d={box(13.5, 4, 6.5, 6.5, 1.5)} {...line} />
          <Path d={box(4, 13.5, 6.5, 6.5, 1.5)} {...line} />
          <Path d="M14 14h2v2h-2zM18 14h2v6h-6v-2h4z" {...line} />
        </>
      ) : null}
      {name === "sun" ? (
        <>
          <Circle cx={12} cy={12} r={4} {...line} />
          <Path
            d="M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
            {...line}
          />
        </>
      ) : null}
      {name === "moon" ? <Path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" {...line} /> : null}
      {name === "heart" ? (
        <Path d="M12 20s-7-4.5-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.5-7 10-7 10z" {...line} />
      ) : null}
      {name === "warning" ? (
        <>
          <Path d="M12 4L3.5 19h17z" {...line} />
          <Path d="M12 10v4M12 16.5h.01" {...line} />
        </>
      ) : null}
      {name === "swap" ? (
        <Path d="M7 16V4m0 0L4 7m3-3l3 3M17 8v12m0 0l3-3m-3 3l-3-3" {...line} />
      ) : null}
      {name === "refresh" ? <Path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7" {...line} /> : null}
      {name === "edit" ? <Path d="M15.5 4.5l4 4L8 20H4v-4z" {...line} /> : null}
      {name === "download" ? <Path d="M12 4v11m0 0l-4-4m4 4l4-4M4 19h16" {...line} /> : null}
      {name === "trash" ? <Path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" {...line} /> : null}
      {name === "more" ? (
        <>
          <Circle cx={6} cy={12} r={1.5} fill={color} />
          <Circle cx={12} cy={12} r={1.5} fill={color} />
          <Circle cx={18} cy={12} r={1.5} fill={color} />
        </>
      ) : null}
    </Svg>
  );
}
