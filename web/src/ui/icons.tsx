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

export const ArrowUp = (p: IconProps) => (<Svg {...p}><path d="M8 13V3.5M4 7l4-4 4 4" /></Svg>);
export const ArrowDown = (p: IconProps) => (<Svg {...p}><path d="M8 3v9.5M4 9l4 4 4-4" /></Svg>);
export const Info = (p: IconProps) => (<Svg {...p}><circle cx="8" cy="8" r="6.25" /><path d="M8 7.25V11" /><circle cx="8" cy="5" r="0.4" fill="currentColor" stroke="none" /></Svg>);
export const Check = (p: IconProps) => (<Svg {...p}><path d="M3 8.5l3.25 3.25L13 5" /></Svg>);
export const Copy = (p: IconProps) => (<Svg {...p}><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" /></Svg>);
export const Close = (p: IconProps) => (<Svg {...p}><path d="M4 4l8 8M12 4l-8 8" /></Svg>);
export const ChevronDown = (p: IconProps) => (<Svg {...p}><path d="M4 6l4 4 4-4" /></Svg>);
export const Sun = (p: IconProps) => (<Svg {...p}><circle cx="8" cy="8" r="2.75" /><path d="M8 1.5v1.25M8 13.25v1.25M1.5 8h1.25M13.25 8h1.25M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9" /></Svg>);
export const Moon = (p: IconProps) => (<Svg {...p}><path d="M13.25 9.6A5.5 5.5 0 0 1 6.4 2.75a5.5 5.5 0 1 0 6.85 6.85z" /></Svg>);
export const Monitor = (p: IconProps) => (<Svg {...p}><rect x="1.75" y="2.5" width="12.5" height="8.5" rx="1.25" /><path d="M5.5 13.75h5M8 11v2.75" /></Svg>);
