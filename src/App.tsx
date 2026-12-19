/**
 * DrugNova main application shell.
 *
 * Coordinates disease selection (pre-filled with Sickle Cell Anemia:
 * MONDO_0011382 / EFO_0700066), live SSE 4-stage sequential workflow progress,
 * and structured results visualization with explicit loading, empty, and error states.
 */

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import type {
  AgentStageProgress,
  AnalysisReport,
} from '../shared/types.ts';
import {
  fetchDiseasePresets,
  runAnalysisStream,
  type DiseasePresetOption,
} from './services/apiClient.ts';
import { DiseaseSearchPanel } from './components/DiseaseSearchPanel.tsx';
import { Header } from './components/Header.tsx';
import { ResultsDashboard } from './components/ResultsDashboard.tsx';
import { WorkflowProgress } from './components/WorkflowProgress.tsx';

const DEFAULT_DISEASE = {
  diseaseName: 'Sickle Cell Anemia',
  primaryId: 'MONDO_0011382',
  efoId: 'EFO_0700066',
  mondoId: 'MONDO_0011382',
};

const INITIAL_STAGES: AgentStageProgress[] = [
  {
    stage: 'program_lead',
    label: 'Program Lead Agent',
    order: 1,
    status: 'pending',
    summary:
      'Coordinates workflow scope and compiles final evidence-grounded report',
  },
  {
    stage: 'biology',
    label: 'Biology Agent',
    order: 2,
    status: 'pending',
    summary:
      'Retrieves disease-associated genes, molecular targets, and pathways from Open Targets',
  },
  {
    stage: 'repurposing',
    label: 'Repurposing Agent',
    order: 3,
    status: 'pending',
    summary:
      'Retrieves known drugs, clinical phases, and mechanisms of action from ChEMBL',
  },
  {
    stage: 'evidence_critic',
    label: 'Evidence Critic Agent',
    order: 4,
    status: 'pending',
    summary:
      'Audits PubMed literature, applies transparent evidence categories, and surfaces risk flags',
  },
];

export default function App() {
  const [presets, setPresets] = useState<DiseasePresetOption[]>([]);
  const [diseaseName, setDiseaseName] = useState(DEFAULT_DISEASE.diseaseName);
  const [primaryId, setPrimaryId] = useState(DEFAULT_DISEASE.primaryId);
  const [efoId, setEfoId] = useState(DEFAULT_DISEASE.efoId);
  const [mondoId, setMondoId] = useState(DEFAULT_DISEASE.mondoId);
  const [maxTargets, setMaxTargets] = useState(12);
  const [maxCandidates, setMaxCandidates] = useState(8);

  const [stages, setStages] = useState<AgentStageProgress[]>(INITIAL_STAGES);
  const [isRunning, setIsRunning] = useState(false);
  const [report, setReport] = useState<AnalysisReport | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetchDiseasePresets()
      .then((list) => setPresets(list))
      .catch(() => {
        // Preset bar is optional; fallback default remains active
      });

    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleSelectDisease = (selection: {
    diseaseName: string;
    primaryId: string;
    efoId?: string;
    mondoId?: string;
  }) => {
    setDiseaseName(selection.diseaseName);
    setPrimaryId(selection.primaryId);
    setEfoId(selection.efoId ?? '');
    setMondoId(selection.mondoId ?? '');
    setErrorMessage(null);
  };

  const handleChangeDiseaseName = (value: string) => {
    setDiseaseName(value);
    // Clear pre-bound ontology IDs when researcher types a custom disease name
    if (
      value.trim().toLowerCase() !== DEFAULT_DISEASE.diseaseName.toLowerCase()
    ) {
      setPrimaryId('');
      setEfoId('');
      setMondoId('');
    }
  };

  const handleResetDefault = () => {
    abortControllerRef.current?.abort();
    setIsRunning(false);
    setDiseaseName(DEFAULT_DISEASE.diseaseName);
    setPrimaryId(DEFAULT_DISEASE.primaryId);
    setEfoId(DEFAULT_DISEASE.efoId);
    setMondoId(DEFAULT_DISEASE.mondoId);
    setMaxTargets(12);
    setMaxCandidates(8);
    setStages(INITIAL_STAGES);
    setReport(null);
    setErrorMessage(null);
  };

  const handleRunAnalysis = async () => {
    const trimmedName = diseaseName.trim();
    if (trimmedName.length < 2) {
      setErrorMessage('Please enter a disease name before starting an analysis.');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsRunning(true);
    setErrorMessage(null);
    setReport(null);
    setStages(INITIAL_STAGES);

    try {
      const completedReport = await runAnalysisStream(
        {
          diseaseName: trimmedName,
          diseaseId: primaryId || undefined,
          efoId: efoId || undefined,
          mondoId: mondoId || undefined,
          maxTargets,
          maxCandidates,
        },
        (event) => {
          if (event.type === 'stage') {
            setStages((prev) =>
              prev.map((item) =>
                item.stage === event.stage.stage ? event.stage : item
              )
            );
          }
        },
        controller.signal
      );

      setReport(completedReport);
      setStages(completedReport.stages);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        return;
      }
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while running the multi-agent workflow.'
      );
    } finally {
      setIsRunning(false);
    }
  };

  const handleNavigateSection = (sectionId: string) => {
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header
        isRunning={isRunning}
        hasReport={Boolean(report)}
        onRunAnalysis={handleRunAnalysis}
        onNavigateSection={handleNavigateSection}
      />

      <main className="flex-1">
        <DiseaseSearchPanel
          diseaseName={diseaseName}
          primaryId={primaryId}
          efoId={efoId}
          mondoId={mondoId}
          maxTargets={maxTargets}
          maxCandidates={maxCandidates}
          presets={presets}
          isRunning={isRunning}
          onSelectDisease={handleSelectDisease}
          onChangeDiseaseName={handleChangeDiseaseName}
          onChangeMaxTargets={setMaxTargets}
          onChangeMaxCandidates={setMaxCandidates}
          onRunAnalysis={handleRunAnalysis}
          onResetDefault={handleResetDefault}
        />

        <WorkflowProgress stages={stages} isRunning={isRunning} />

        {/* Error state */}
        {errorMessage && (
          <section
            role="alert"
            className="mx-auto max-w-[1360px] px-6 pt-6"
          >
            <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/80 p-5 text-sm text-rose-900">
              <AlertCircle
                className="mt-0.5 h-5 w-5 shrink-0 text-rose-700"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-semibold">Analysis could not be completed</p>
                <p className="text-xs leading-relaxed text-rose-800">
                  {errorMessage}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Active Loading State */}
        {isRunning && !report && (
          <section className="mx-auto max-w-[1360px] px-6 py-8">
            <div className="rounded-xl border border-slate-200 bg-white p-8 flex flex-col items-center justify-center text-center gap-3">
              <Loader2
                className="h-6 w-6 animate-spin text-sky-800"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-display text-sm font-semibold text-slate-900">
                  Retrieving live biological evidence for {diseaseName}
                </p>
                <p className="max-w-md text-xs leading-relaxed text-slate-500">
                  Querying Open Targets GraphQL, ChEMBL REST mechanisms, and
                  NCBI PubMed E-utilities sequentially before running Gemini
                  grounded synthesis. Live multi-API queries typically take
                  25–50 seconds.
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Empty / Pre-run Guidance State */}
        {!isRunning && !report && !errorMessage && (
          <section className="mx-auto max-w-[1360px] px-6 py-8">
            <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
              <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
                <div className="space-y-1.5">
                  <p className="font-mono text-xs text-slate-500">
                    01. Disease-to-Target Grounding
                  </p>
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Open Targets Ontology Verification
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Validates disease identifiers (such as{' '}
                    <span className="font-mono">MONDO_0011382</span> and{' '}
                    <span className="font-mono">EFO_0700066</span> for Sickle
                    Cell Anemia) and retrieves human protein targets, UniProt
                    mappings, evidence modalities, and Reactome pathways.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="font-mono text-xs text-slate-500">
                    02. Target-to-Drug Mechanism Mapping
                  </p>
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    ChEMBL Pharmacology & Indications
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Retrieves curated drug-target mechanisms of action, clinical
                    development phases, safety flags (black box or withdrawn
                    warnings), and approved indications to separate existing
                    precedent from repurposing candidates.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="font-mono text-xs text-slate-500">
                    03. Literature Audit & Synthesis
                  </p>
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    PubMed Citations & Grounded Interpretation
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Verifies direct drug-disease publications in PubMed with
                    clickable PMID links, assigns transparent rule-based
                    evidence categories without arbitrary scores, and separates
                    Gemini interpretation from empirical facts.
                  </p>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Populated Results Dashboard */}
        {report && <ResultsDashboard report={report} />}
      </main>

      <footer className="mt-auto border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1360px] flex-col gap-2 px-6 py-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>
            DrugNova — Research prototype for hypothesis generation only. Not
            for clinical decision-making.
          </p>
          <p className="text-slate-400">
            Data sources: Open Targets Platform · EMBL-EBI ChEMBL · NCBI PubMed
          </p>
        </div>
      </footer>
    </div>
  );
}
