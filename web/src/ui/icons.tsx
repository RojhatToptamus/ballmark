// Functional icons only (direction, information, actions). 16 px grid, 1.5 px stroke, current text color.
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {children}
    </svg>
  );
}

export const Info = (p: IconProps) => (<Svg {...p}><circle cx="8" cy="8" r="6.25" /><path d="M8 7.25V11" /><circle cx="8" cy="5" r="0.4" fill="currentColor" stroke="none" /></Svg>);
export const Check = (p: IconProps) => (<Svg {...p}><path d="M3 8.5l3.25 3.25L13 5" /></Svg>);
export const Copy = (p: IconProps) => (<Svg {...p}><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" /></Svg>);
export const Close = (p: IconProps) => (<Svg {...p}><path d="M4 4l8 8M12 4l-8 8" /></Svg>);
export const ChevronDown = (p: IconProps) => (<Svg {...p}><path d="M4 6l4 4 4-4" /></Svg>);
export const Sun = (p: IconProps) => (<Svg {...p}><circle cx="8" cy="8" r="2.75" /><path d="M8 1.5v1.25M8 13.25v1.25M1.5 8h1.25M13.25 8h1.25M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9" /></Svg>);
export const Moon = (p: IconProps) => (<Svg {...p}><path d="M13.25 9.6A5.5 5.5 0 0 1 6.4 2.75a5.5 5.5 0 1 0 6.85 6.85z" /></Svg>);
export const ChevronUp = (p: IconProps) => (<Svg {...p}><path d="M4 10l4-4 4 4" /></Svg>);
export const ChevronRight = (p: IconProps) => (<Svg {...p}><path d="M6 4l4 4-4 4" /></Svg>);
export const ArrowLeft = (p: IconProps) => (<Svg {...p}><path d="M13 8H3M7 4L3 8l4 4" /></Svg>);
export const External = (p: IconProps) => (<Svg {...p}><path d="M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5M9.5 2.5h4v4M13.5 2.5L7.5 8.5" /></Svg>);
export const Search = (p: IconProps) => (<Svg {...p}><circle cx="7" cy="7" r="4.75" /><path d="M10.5 10.5l3 3" /></Svg>);
export const MenuIcon = (p: IconProps) => (<Svg {...p}><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></Svg>);
export const Warning = (p: IconProps) => (<Svg {...p}><path d="M8 2.25l6.25 11H1.75z" /><path d="M8 6.75v2.75" /><circle cx="8" cy="11.4" r="0.4" fill="currentColor" stroke="none" /></Svg>);
export const SortIcon = ({ sorted, ...p }: IconProps & { sorted: "asc" | "desc" | null; "data-active"?: boolean }) => (
  <Svg {...p}>
    <path d="M5.5 6.5L8 4l2.5 2.5" opacity={sorted === "desc" ? 0.35 : 1} />
    <path d="M5.5 9.5L8 12l2.5-2.5" opacity={sorted === "asc" ? 0.35 : 1} />
  </Svg>
);
