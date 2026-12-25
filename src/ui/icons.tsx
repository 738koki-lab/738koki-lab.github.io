const PATHS = {
  home: "M4 11l8-7 8 7v9H4zM10 20v-6h4v6",
  funds: "M4 6h16v12H4zM4 10h16M8 15h3",
  spend: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  wish: "M6 3h12v18l-6-4-6 4z",
  reorder: "M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5",
  reagents: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8 15h8",
  supplies: "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8",
  assets: "M4 5h16v11H4zM9 20h6M12 16v4",
  settings: "M4 8h10M18 8h2M4 16h2M10 16h10M14 5.500v5M6.500 13.500v5",
  scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 8h3v3H8zM13 8h3v3h-3zM8 13h3v3H8zM13 13h3v3h-3z",
  search: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM16 16l4.500 4.500",
  menu: "M5 7h14M5 12h14M5 17h14",
  back: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  close: "M6 6l12 12M18 6L6 18",
  check: "M5 12.500l4.500 4.500L19 7.500",
} as const;
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
);
export const Logo = () => (
  <svg aria-hidden="true" width="26" height="26" viewBox="0 0 26 26" fill="currentColor">
    <path fillRule="evenodd" d="M0 0h18v18H0zM4 4v10h10V4z" />
    <path d="M7 7h4v4H7zM21 0h5v5h-5zM21 9h5v5h-5zM0 21h5v5H0zM9 21h5v5H9zM21 21h5v5h-5z" />
  </svg>
);
