/**
 * Open Targets Disease-Associated Genes & Molecular Pathways table.
 */

import { ExternalLink } from 'lucide-react';
import type { BiologicalTarget, DiseaseProfile } from '../../shared/types.ts';

interface TargetLandscapeSectionProps {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
}

export function TargetLandscapeSection({
  disease,
  targets,
}: TargetLandscapeSectionProps) {
  if (targets.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-medium text-slate-900">
          No biological targets returned from Open Targets.
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Try selecting a broader disease ontology term or verifying the EFO/MONDO identifier.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 px-5 py-4 sm:px-6">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900">
            Open Targets Associated Genes & Pathways
          </h3>
          <p className="text-xs text-slate-500">
            Top {targets.length} biological targets associated with{' '}
            {disease.resolvedName} ({disease.primaryId})
          </p>
        </div>
        <a
          href={disease.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-sky-800 hover:underline"
        >
          <span>View full association list on Open Targets</span>
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-600">
              <th className="py-3 pl-5 pr-3 font-semibold sm:pl-6">Rank</th>
              <th className="px-3 py-3 font-semibold">Target Gene</th>
              <th className="px-3 py-3 font-semibold">Identifiers</th>
              <th className="px-3 py-3 font-semibold">Evidence Modalities</th>
              <th className="px-3 py-3 font-semibold">Reactome Pathways</th>
              <th className="py-3 pl-3 pr-5 font-semibold sm:pr-6">
                Tractability
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {targets.map((target) => (
              <tr
                key={target.ensemblId}
                className="align-top transition-colors hover:bg-slate-50/60"
              >
                <td className="py-3.5 pl-5 pr-3 font-mono text-slate-500 tabular-nums sm:pl-6">
                  {String(target.associationRank).padStart(2, '0')}
                </td>
                <td className="px-3 py-3.5 min-w-[180px]">
                  <a
                    href={target.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-sm font-semibold text-sky-800 hover:underline"
                  >
                    <span>{target.approvedSymbol}</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                  <p className="mt-0.5 text-slate-600">{target.approvedName}</p>
                </td>
                <td className="px-3 py-3.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                  <div>{target.ensemblId}</div>
                  <div className="text-slate-500">
                    {target.uniprotId
                      ? `UniProt: ${target.uniprotId}`
                      : 'No UniProt mapping'}
                  </div>
                </td>
                <td className="px-3 py-3.5 text-slate-700 min-w-[170px]">
                  {target.evidenceDatatypes.length > 0
                    ? target.evidenceDatatypes.map((d) => d.label).join(' · ')
                    : '—'}
                </td>
                <td className="px-3 py-3.5 text-slate-600 min-w-[220px]">
                  {target.pathways.length > 0
                    ? target.pathways
                        .slice(0, 3)
                        .map((p) => p.pathwayName)
                        .join(' · ')
                    : 'No Reactome pathways listed'}
                </td>
                <td className="py-3.5 pl-3 pr-5 text-slate-600 min-w-[160px] sm:pr-6">
                  {target.tractabilitySummary.length > 0
                    ? target.tractabilitySummary.slice(0, 2).join(' · ')
                    : 'Not annotated'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
