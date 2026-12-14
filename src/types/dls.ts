export type TacticalAction =
  | "PASS"
  | "THROUGH_PASS"
  | "SHOOT"
  | "DRIBBLE"
  | "DEFEND";

export type TeamAffiliation =
  | "ours"
  | "opponent"
  | "goalkeeper_ours"
  | "goalkeeper_opponent";

export type MarkingStatus = "free" | "marked" | "pressing";

export type MatchPhase =
  | "attacking"
  | "counter_attack"
  | "build_up"
  | "defending"
  | "set_piece";

export type AttackDirection =
  | "left_to_right"
  | "right_to_left"
  | "towards_goal"
  | "unclear";

export type CameraAngle =
  | "broadcast_wide"
  | "tele_angled"
  | "goal_line"
  | "close_up";

export interface BoundingBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

export interface PitchPoint {
  x: number;
  y: number;
}

export interface PitchSegmentation {
  polygon: PitchPoint[];
  penaltyBoxPolygon?: PitchPoint[];
  coveragePercent: number;
  cameraAngle: CameraAngle;
}

export interface BallDetection {
  x: number;
  y: number;
  bbox: BoundingBox;
  confidence: number;
  carrier: "ours" | "opponent" | "loose";
  pitchZone: string;
}

export interface DetectedPlayer {
  id: string;
  trackId: string;
  team: TeamAffiliation;
  role: string;
  label: string;
  x: number;
  y: number;
  bbox: BoundingBox;
  confidence: number;
  hasBall: boolean;
  isControlled: boolean;
  markingStatus: MarkingStatus;
}

export interface MatchSituation {
  phase: MatchPhase;
  summaryEn: string;
  summaryBn: string;
  pressureLevel: "low" | "medium" | "high";
  keyObservationBn: string;
}

export interface TacticalRecommendation {
  action: TacticalAction;
  actionLabelBn: string;
  dlsButtonHint: string;
  confidence: number;
  targetCoordinates: {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
  };
  explanationBn: string;
  stepByStepBn: string[];
  alternativeAction: TacticalAction;
  alternativeReasonBn: string;
}

export interface DlsAnalysisResult {
  isValidGameplay: boolean;
  invalidReasonBn?: string;
  ourTeamColor: string;
  opponentTeamColor: string;
  attackDirection: AttackDirection;
  pitchSegmentation: PitchSegmentation;
  ball: BallDetection;
  players: DetectedPlayer[];
  matchSituation: MatchSituation;
  recommendation: TacticalRecommendation;
}

export interface FrameEntry {
  id: string;
  frameIndex: number;
  timestampLabel: string;
  title: string;
  dataUrl: string;
  base64: string;
  mimeType: string;
  thumbnailDataUrl: string;
  status: "pending" | "analyzing" | "done" | "error";
  error?: string;
  analysis: DlsAnalysisResult | null;
}

export interface VisualBaselineSummary {
  totalFrames: number;
  segmentedFrames: number;
  avgPitchCoverage: number;
  avgPlayersDetected: number;
  ballDetectionRate: number;
  uniqueTrackCount: number;
}

export interface AnalyzeRequestHint {
  ourTeamColorHint: string;
  attackDirectionHint: "auto" | "left_to_right" | "right_to_left";
}

export interface SampleMatch {
  id: string;
  title: string;
  titleBn: string;
  description: string;
  imageUrl: string;
  ourTeamColorHint: string;
  attackDirectionHint: "auto" | "left_to_right" | "right_to_left";
}

export interface UserProfile {
  id: string;
  name: string;
  clubName: string;
  defaultJerseyColor: string;
  lockedKitImageUrl?: string;
  lockTeamKit?: boolean;
}

export interface SavedFrameSnapshot {
  id: string;
  frameIndex: number;
  timestampLabel: string;
  title: string;
  thumbnailDataUrl: string;
  result: DlsAnalysisResult;
}

export interface SavedAnalysis {
  id: string;
  profileId: string;
  createdAt: string;
  title: string;
  thumbnailDataUrl: string;
  hints: AnalyzeRequestHint;
  result: DlsAnalysisResult;
  frames?: SavedFrameSnapshot[];
}
