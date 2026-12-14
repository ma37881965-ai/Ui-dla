export const SAVED_TEAM_KIT_IMAGE_URL = "/assets/aistudio/1796268502011_c35a7e0b.jpg";

export const DEFAULT_TEAM_KIT_LABEL = "Sky Cyan Camo & White Shorts";

export interface TeamKitSignature {
  presetId: "sky_cyan_camo_white" | "custom";
  locked: boolean;
  label: string;
  kitImageUrl: string;
  shirtDescription: string;
  shortsDescription: string;
  socksDescription: string;
  primaryHex: string;
  secondaryHex: string;
  hueCenterDeg: number;
  hueToleranceDeg: number;
  minSaturation: number;
  minValue: number;
  expectWhiteShorts: boolean;
}

export const DEFAULT_LOCKED_TEAM_KIT: TeamKitSignature = {
  presetId: "sky_cyan_camo_white",
  locked: true,
  label: DEFAULT_TEAM_KIT_LABEL,
  kitImageUrl: SAVED_TEAM_KIT_IMAGE_URL,
  shirtDescription: "Sky Cyan / Aqua camo jersey with white collar & pattern",
  shortsDescription: "White shorts with thin cyan trim",
  socksDescription: "Bright Cyan / Aqua socks",
  primaryHex: "#3EC4E2",
  secondaryHex: "#F8FAFC",
  hueCenterDeg: 192,
  hueToleranceDeg: 28,
  minSaturation: 0.18,
  minValue: 0.4,
  expectWhiteShorts: true,
};

export const TEAM_COLOR_OPTIONS = [
  DEFAULT_TEAM_KIT_LABEL,
  "Cyan / Light Blue",
  "Red & White",
  "Blue",
  "White",
  "Yellow",
  "Green",
  "Black",
  "auto",
];

export function isCyanCamoKitHint(hint?: string | null): boolean {
  if (!hint) return false;
  const lower = hint.toLowerCase();
  return (
    lower.includes("cyan") ||
    lower.includes("sky") ||
    lower.includes("aqua") ||
    lower.includes("turquoise") ||
    lower.includes("teal")
  );
}

/**
 * Checks whether a detected color description string plausibly matches a saved hint.
 */
export function colorLabelMatchesHint(
  detectedColor?: string | null,
  hint?: string | null
): boolean {
  if (!hint || hint.toLowerCase() === "auto") return true;
  if (!detectedColor) return false;

  const d = detectedColor.toLowerCase();
  const h = hint.toLowerCase();

  if (isCyanCamoKitHint(h)) {
    // Reject obvious wrong opponent colors if they appear without cyan/sky/aqua/light blue
    const matchesCyan =
      d.includes("cyan") ||
      d.includes("sky") ||
      d.includes("aqua") ||
      d.includes("turquoise") ||
      d.includes("teal") ||
      d.includes("light blue") ||
      d.includes("ice blue");
    if (matchesCyan) return true;
    // Allow generic "blue & white" ONLY if not explicitly dark/navy/royal
    if (
      d.includes("blue") &&
      d.includes("white") &&
      !d.includes("dark") &&
      !d.includes("navy") &&
      !d.includes("royal")
    ) {
      return true;
    }
    return false;
  }

  const tokens = h
    .split(/[^a-z]+/)
    .filter((tok) => tok.length >= 3 && tok !== "and" && tok !== "with" && tok !== "shorts" && tok !== "camo");
  return tokens.some((tok) => d.includes(tok));
}

/**
 * Detects when an AI vision response accidentally inverted "ours" and "opponent"
 * relative to the user's locked jersey color hint.
 */
export function shouldSwapTeamsForLockedKit(params: {
  ourTeamColor?: string | null;
  opponentTeamColor?: string | null;
  ourTeamColorHint?: string | null;
}): boolean {
  const hint = params.ourTeamColorHint;
  if (!hint || hint.toLowerCase() === "auto") return false;

  const ourMatches = colorLabelMatchesHint(params.ourTeamColor, hint);
  const oppMatches = colorLabelMatchesHint(params.opponentTeamColor, hint);

  return !ourMatches && oppMatches;
}
