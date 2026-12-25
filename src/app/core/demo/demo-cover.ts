/** What a demo cover shows. Drawn here, so the demo needs neither the network nor anyone's artwork. */
export type Scene = 'sea' | 'space' | 'forest' | 'city' | 'peaks' | 'music';

const shapes: Record<Scene, (dark: string, mid: string, light: string) => string> = {
  sea: (dark, mid, light) => `
    <path d="M0 88q12-6 23 0t23 0 23 0 23 0v42H0z" fill="${mid}"/><path d="M0 102q12-6 23 0t23 0 23 0 23 0v28H0z" fill="${dark}"/>
    <path d="M62 88V54h10v34z" fill="${dark}"/><path d="M59 54l8-10 8 10z" fill="${dark}"/><circle cx="67" cy="60" r="3" fill="${light}"/>
    <path d="M14 92h26l-6 8H20z" fill="${dark}"/><path d="M27 66v24H15z" fill="${light}"/>`,
  space: (dark, mid, light) => `
    <circle cx="20" cy="22" r="1.5" fill="${light}"/><circle cx="74" cy="16" r="1" fill="${light}"/><circle cx="82" cy="52" r="1.5" fill="${light}"/>
    <circle cx="12" cy="64" r="1" fill="${light}"/><circle cx="38" cy="12" r="1" fill="${light}"/><circle cx="46" cy="142" r="52" fill="${dark}"/>
    <ellipse cx="46" cy="66" rx="34" ry="8" fill="none" stroke="${light}" stroke-width="2.5" transform="rotate(-18 46 66)"/>
    <circle cx="46" cy="66" r="18" fill="${mid}"/><path d="M12 66a34 8 0 0 0 68 0" fill="none" stroke="${light}" stroke-width="2.5" transform="rotate(-18 46 66)"/>`,
  forest: (dark, mid, light) => `
    <path d="M0 92q30-18 92-4v42H0z" fill="${mid}"/>
    <path d="M22 46l14 30H8zM22 62l17 34H5z" fill="${dark}"/><path d="M66 38l15 34H51zM66 58l19 38H47z" fill="${dark}"/>
    <path d="M0 108q46-14 92 2v20H0z" fill="${dark}"/><circle cx="45" cy="98" r="2.5" fill="${light}"/><circle cx="54" cy="90" r="1.8" fill="${light}"/>`,
  city: (dark, mid, light) => `
    <path d="M0 74h16V58h14v20h12V48h16v30h12V62h22v68H0z" fill="${mid}"/><path d="M0 98h20V84h18v14h16V78h18v18h20v34H0z" fill="${dark}"/>
    <path d="M24 90h4v4h-4zM32 90h3v4h-3zM58 84h4v4h-4zM65 84h4v4h-4zM58 94h4v4h-4zM6 104h4v4H6zM80 102h4v4h-4zM44 104h4v4h-4z" fill="${light}"/>`,
  peaks: (dark, mid, light) => `
    <path d="M-10 104l34-50 30 50zM36 104l32-60 40 60z" fill="${mid}"/><path d="M24 54l-8 12 8-3 7 4zM68 44l-9 17 9-4 10 4z" fill="${light}"/>
    <path d="M0 104q24-12 46-4t46-6v36H0z" fill="${dark}"/>`,
  music: (dark, mid, light) => `
    <path d="M0 70q23-16 46 0t46 0v60H0z" fill="${mid}"/><path d="M0 92q23-16 46 0t46 0v38H0z" fill="${dark}"/>
    <path d="M36 82V46l28-7v36" fill="none" stroke="${light}" stroke-width="4"/><ellipse cx="30" cy="83" rx="7" ry="5" fill="${light}"/><ellipse cx="58" cy="76" rx="7" ry="5" fill="${light}"/>`,
};

/** A small picture as an address an `<img>` takes. `hue`: 0–360, one per franchise, so its parts look related. */
export function demoCover(scene: Scene, hue: number): string {
  const color = (shift: number, saturation: number, light: number) => `hsl(${hue + shift} ${saturation}% ${light}%)`;
  const drawing = shapes[scene](color(20, 45, 20), color(10, 45, 38), color(40, 90, 88));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 92 130" width="184" height="260">
    <linearGradient id="sky" x2="0" y2="1"><stop stop-color="${color(0, 60, 42)}"/><stop offset="1" stop-color="${color(50, 85, 76)}"/></linearGradient>
    <path d="M0 0h92v130H0z" fill="url(#sky)"/><circle cx="30" cy="34" r="11" fill="${color(50, 95, 90)}"/>${drawing}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg.replace(/\s*\n\s*/g, ''))}`;
}
