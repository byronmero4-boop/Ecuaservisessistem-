import { ArrowUpRight, Lock } from 'lucide-react';

interface LockedModuleCardProps {
  title: string;
  description: string;
  currentPlanName: string;
  requiredPlansLabel: string;
  features: string[];
  onRequestUpgrade: () => void;
}

export function LockedModuleCard({
  title,
  description,
  currentPlanName,
  requiredPlansLabel,
  features,
  onRequestUpgrade,
}: LockedModuleCardProps) {
  return (
    <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
      <div className="flex items-start gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700">
          <Lock className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          <p className="mt-1 text-sm text-slate-600">{description}</p>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700">
              Plan actual: <strong className="text-slate-900">{currentPlanName}</strong>
            </span>
            <span className="rounded-md border border-fiscal-200 bg-fiscal-50 px-2.5 py-1 font-medium text-fiscal-700">
              Disponible en: <strong>{requiredPlansLabel}</strong>
            </span>
          </div>

          <ul className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-700">
            {features.map((feat) => (
              <li key={feat} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-fiscal-600" />
                <span>{feat}</span>
              </li>
            ))}
          </ul>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onRequestUpgrade}
              className="inline-flex items-center gap-1.5 rounded-lg bg-fiscal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-fiscal-800"
            >
              Solicitar upgrade de plan
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
