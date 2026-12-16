// Per-member colors for attribution highlights. Index = members.color.
export const MEMBER_COLORS = [
  { solid: "#2563eb", soft: "#dbeafe" }, // blue
  { solid: "#db2777", soft: "#fce7f3" }, // pink
  { solid: "#059669", soft: "#d1fae5" }, // green
  { solid: "#d97706", soft: "#fef3c7" }, // amber
  { solid: "#7c3aed", soft: "#ede9fe" }, // violet
  { solid: "#0891b2", soft: "#cffafe" }, // cyan
  { solid: "#dc2626", soft: "#fee2e2" }, // red
  { solid: "#4d7c0f", soft: "#ecfccb" }, // lime
];
export const colorFor = (i: number) => MEMBER_COLORS[((i % MEMBER_COLORS.length) + MEMBER_COLORS.length) % MEMBER_COLORS.length];
