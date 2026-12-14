import {
  ArrowRight,
  Compass,
  Crosshair,
  Footprints,
  Shield,
  Zap,
} from "lucide-react";
import type { DlsAnalysisResult, TacticalAction } from "../types/dls";

interface RecommendationPanelProps {
  analysis: DlsAnalysisResult;
}

const ACTION_META: Record<
  TacticalAction,
  {
    titleEn: string;
    accentBg: string;
    accentText: string;
    border: string;
    Icon: typeof ArrowRight;
  }
> = {
  PASS: {
    titleEn: "Short / Safe Pass",
    accentBg: "bg-emerald-50",
    accentText: "text-emerald-800",
    border: "border-emerald-200",
    Icon: ArrowRight,
  },
  THROUGH_PASS: {
    titleEn: "Through Pass",
    accentBg: "bg-sky-50",
    accentText: "text-sky-800",
    border: "border-sky-200",
    Icon: Zap,
  },
  SHOOT: {
    titleEn: "Take the Shot",
    accentBg: "bg-amber-50",
    accentText: "text-amber-900",
    border: "border-amber-200",
    Icon: Crosshair,
  },
  DRIBBLE: {
    titleEn: "Dribble & Advance",
    accentBg: "bg-violet-50",
    accentText: "text-violet-900",
    border: "border-violet-200",
    Icon: Footprints,
  },
  DEFEND: {
    titleEn: "Defend & Contain",
    accentBg: "bg-rose-50",
    accentText: "text-rose-900",
    border: "border-rose-200",
    Icon: Shield,
  },
};

const PHASE_LABELS: Record<string, string> = {
  attacking: "Final-Third Attack",
  counter_attack: "Counter Attack",
  build_up: "Possession Build-up",
  defending: "Defensive Phase",
  set_piece: "Set Piece",
};

export default function RecommendationPanel({
  analysis,
}: RecommendationPanelProps) {
  if (!analysis.isValidGameplay) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-5 space-y-2">
        <h3 className="text-base font-semibold text-rose-900">
          Valid DLS Screenshot Required
        </h3>
        <p className="text-base text-slate-700 font-bengali leading-relaxed">
          {analysis.invalidReasonBn ||
            "অনুগ্রহ করে Dream League Soccer ম্যাচের একটি স্পষ্ট গেমপ্লে স্ক্রিনশট আপলোড করুন।"}
        </p>
      </div>
    );
  }

  const { recommendation, matchSituation, ball } = analysis;
  const meta = ACTION_META[recommendation.action] || ACTION_META.PASS;
  const ActionIcon = meta.Icon;

  return (
    <div className="space-y-4">
      {/* Primary Tactical Decision Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5 shadow-xs">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-slate-500">
              Recommended Tactical Action ·{" "}
              <span className="tabular-nums">{recommendation.confidence}% confidence</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 font-bengali">
              {recommendation.actionLabelBn}
            </h2>
            <p className="text-sm font-medium text-slate-600">
              {meta.titleEn} · DLS Control: {recommendation.dlsButtonHint}
            </p>
          </div>

          <div
            className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 ${meta.accentBg} ${meta.accentText} ${meta.border}`}
          >
            <ActionIcon className="w-6 h-6" />
          </div>
        </div>

        {/* Bengali Explanation */}
        <div className="pt-4 border-t border-slate-100 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 font-bengali">
              কেন এই সিদ্ধান্তটি সেরা (বাংলা বিশ্লেষণ)
            </h3>
            <span className="text-xs text-slate-500">Bengali Coach Brief</span>
          </div>
          <p className="text-[16px] text-slate-800 font-bengali leading-[1.75]">
            {recommendation.explanationBn}
          </p>
        </div>

        {/* Step by Step Bengali Guide */}
        {recommendation.stepByStepBn && recommendation.stepByStepBn.length > 0 && (
          <div className="pt-4 border-t border-slate-100 space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900 font-bengali">
              কীভাবে খেলবেন (ধাপে ধাপে নির্দেশনা)
            </h3>
            <ol className="space-y-2">
              {recommendation.stepByStepBn.map((step, index) => (
                <li
                  key={index}
                  className="flex items-start gap-2.5 text-[15px] text-slate-700 font-bengali leading-relaxed"
                >
                  <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Backup Alternative */}
        <div className="pt-4 border-t border-slate-100 space-y-1.5">
          <div className="text-xs font-medium text-slate-500">
            Backup Option · {recommendation.alternativeAction.replace("_", " ")}
          </div>
          <p className="text-sm text-slate-700 font-bengali leading-relaxed">
            {recommendation.alternativeReasonBn}
          </p>
        </div>
      </div>

      {/* Match Situation Summary */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-emerald-700 shrink-0" />
            <h3 className="text-base font-semibold text-slate-900">
              Match Situation
            </h3>
          </div>
          <span className="text-xs font-medium text-slate-500">
            {PHASE_LABELS[matchSituation.phase] || matchSituation.phase}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-3 py-3 border-y border-slate-100 text-left">
          <div>
            <div className="text-xs text-slate-500">Ball Carrier</div>
            <div className="text-sm font-semibold text-slate-900 capitalize mt-0.5">
              {ball.carrier}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Pressure</div>
            <div className="text-sm font-semibold text-slate-900 capitalize mt-0.5">
              {matchSituation.pressureLevel}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Pitch Zone</div>
            <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">
              {ball.pitchZone}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-sm text-slate-600 leading-relaxed">
            {matchSituation.summaryEn}
          </p>
          <p className="text-[15px] text-slate-800 font-bengali leading-[1.7]">
            {matchSituation.summaryBn}
          </p>
          <p className="text-sm font-medium text-emerald-800 font-bengali pt-1">
            মূল পর্যবেক্ষণ: {matchSituation.keyObservationBn}
          </p>
        </div>
      </div>
    </div>
  );
}
