# DrugNova — System Architecture & Design Documentation

## 1. Overview

**DrugNova** is an AI-assisted drug repurposing research platform that executes a transparent, verifiable disease-to-target-to-drug-to-literature pipeline. It combines live biomedical data retrieval from **Open Targets**, **ChEMBL**, and **PubMed** with grounded interpretation from **Gemini** via the server-side `@google/genai` Interactions API.

### Scientific Integrity Principles
- **Strict Fact vs. Interpretation Separation:** Retrieved biological records (genes, UniProt IDs, ChEMBL mechanisms, clinical phases, drug indications, and PubMed PMIDs) are displayed with direct source attribution and external verification links. Gemini-generated synthesis is isolated in dedicated interpretation sections.
- **No Fabricated Biology or Scores:** DrugNova never invents genes, drug-target links, citations, or arbitrary numeric "repurposing scores." Instead, it applies transparent, rule-based evidence categories with written rationales.
- **Three-Layer Evidence Distinction:** Every candidate drug clearly separates:
  1. *Established Drug–Target Relationship* (ChEMBL mechanism of action — proves pharmacological target activity, not efficacy in the target disease).
  2. *Target–Disease Biological Association* (Open Targets evidence modalities & Reactome pathways).
  3. *Published Repurposing Literature* (PubMed E-utilities citations with raw hit counts separated from classified direct disease-relevant records and explicit off-disease / target-only flags).
- **Graceful Degradation:** If an external API times out or Gemini is unavailable, DrugNova surfaces explicit audit warnings and falls back deterministically where appropriate rather than silently substituting simulated biological records.

---

## 2. Module Architecture

```text
/
├── Design.md                              # System architecture & integration specification
├── server.ts                              # Express server entry point (port 3000) + Vite middleware
├── shared/
│   ├── types.ts                           # Shared TypeScript contracts across backend & frontend
│   ├── interactionLabels.ts               # Strict sourceType -> scientific interaction label mapping
│   ├── evidenceLabels.ts                  # Human-readable labels for ontology relations & PubMed classes
│   └── sessionKgBuilder.ts                # Deterministic in-memory SessionKnowledgeGraph builder (P2.1)
├── server/
│   ├── config.ts                          # Centralized configuration, allowlisted API URLs, timeouts & presets
│   ├── logger.ts                          # Structured JSON logger with automatic secret redaction
│   ├── services/
│   │   ├── httpClient.ts                  # Timeout-enforced JSON/XML fetch wrappers with bounded backoff
│   │   ├── openTargetsService.ts          # Open Targets GraphQL API v4 + ontology-based disease resolution
│   │   ├── targetEvidenceProfileBuilder.ts # Builds 6 independent TargetEvidenceProfile dimensions (no composite score)
│   │   ├── chemblService.ts               # EMBL-EBI ChEMBL REST API integration
│   │   ├── pubmedService.ts               # NCBI PubMed E-utilities (esearch, esummary, batched XML efetch)
│   │   ├── pubmedClassifierService.ts     # Lightweight Gemini PubMed evidence classifier + deterministic fallback
│   │   ├── candidateAssessmentService.ts  # Deterministic pre-Gemini 4-tier prioritization & 5-row checklist (P1.2)
│   │   ├── citationValidationService.ts   # Post-validation citation guard stripping ungrounded IDs (P1.3)
│   │   └── geminiService.ts               # Server-side @google/genai 4-section evidence-linked synthesis
│   ├── agents/
│   │   ├── biologyAgent.ts                # Stage 2: Open Targets ontology resolution, targets & pathways
│   │   ├── repurposingAgent.ts            # Stage 3: ChEMBL target-to-drug mechanisms & indications
│   │   ├── evidenceCriticAgent.ts         # Stage 4: PubMed retrieval, classification, categorization & risk flags
│   │   └── programLeadAgent.ts            # Stage 1 & Compilation: Sequential coordinator & SSE emitter
│   └── routes/
│       └── analysisRoutes.ts              # Express routes (/api/health, /api/diseases/*, /api/analysis/run)
└── src/
    ├── index.css                          # Tailwind CSS v4 & typography variables
    ├── App.tsx                            # Focused 6-screen navigation shell sharing disease & SSE run state
    ├── services/
    │   ├── apiClient.ts                   # Browser client communicating strictly with /api/*
    │   └── reportPersistence.ts           # P2.3 drugnova.run.v2 JSON export & localStorage history cache
    └── components/
        ├── Header.tsx                     # Capsule-nova brand mark, 6-view nav bar & Export/Print controls
        ├── DiseaseSearchPanel.tsx         # Capsule-nova gradient hero, live Open Targets search & run bar
        ├── WorkflowProgress.tsx           # Connected 4-stage sequential stepper + stage execution log
        ├── ExecutiveSummaryPanel.tsx      # Ontology resolution popover, KPIs & 4-tab Evidence-Linked Synthesis
        ├── CandidateCard.tsx              # 3-layer evidence card, Compare checkbox, classified PMIDs & safety flags
        ├── CandidateComparisonModal.tsx   # P2.2 side-by-side 2–4 candidate evidence comparison matrix
        ├── TargetLandscapeSection.tsx     # 6-dimension Target Evidence Profile cards & collapsible pathway chips
        ├── EvidenceNetworkView.tsx        # P2.1 interactive Session Knowledge Graph & 1-hop inspector drawer
        ├── RunHistoryMenu.tsx             # P2.3 compact saved-runs dropdown for instant disease switching
        └── ResultsDashboard.tsx           # Dedicated Candidates (with sticky compare bar) & Provenance views
```

---

## 3. Sequential Workflow & Data Flow

Rather than running four uncontrolled autonomous loops, DrugNova executes four deterministic, auditable workflow stages coordinated by `programLeadAgent.ts` and streamed live to the React UI over Server-Sent Events (`POST /api/analysis/run?stream=true`):

1. **Stage 1 — Program Lead Agent (`server/agents/programLeadAgent.ts`):**
   - Validates input disease name, optional EFO/MONDO identifiers, and bounded target/candidate limits.
   - Initializes run tracking and emits initial stage states noting ontology resolution scope.
2. **Stage 2 — Biology Agent (`server/agents/biologyAgent.ts` → `openTargetsService.ts`):**
   - Queries `https://api.platform.opentargets.org/api/v4/graphql` to resolve candidate ontology IDs (combining any explicitly supplied `mondoId`/`diseaseId`/`efoId` with Open Targets disease search hits and `dbXRefs`).
   - Evaluates target association counts across candidate IDs, preferring `MONDO` as primary when broader or equivalent disease-level scope is available while cross-referencing `EFO`/trait IDs (e.g., selecting `MONDO_0011382` "sickle cell disease" with 1,643 target associations while cross-referencing `EFO_0700066` "sickle cell disease and related diseases" with 18 associations).
   - Populates `disease.ontologyResolution` and retrieves top associated human targets, SwissProt UniProt accessions, Open Targets `datatypeScores`, granular `datasourceScores`, subcellular locations, Reactome pathways, and tractability buckets for the primary ontology node, building a 6-dimension `TargetEvidenceProfile` per target.
3. **Stage 3 — Repurposing Agent (`server/agents/repurposingAgent.ts` → `chemblService.ts`):**
   - Resolves UniProt accessions to human ChEMBL targets (`/target.json`).
   - Fetches curated drug mechanisms (`/mechanism.json`) and constructs deterministic `DrugTargetEdge` records keyed by `edgeId = "${chemblId}:${targetEnsg}:${mechanismOfAction}"`.
   - Groups retrieved edges by `chemblId`, deduplicates edges strictly by `edgeId`, and preserves all distinct drug–target–mechanism relationships on `candidate.edges` rather than overwriting with a single target.
   - Derives `targetCount` (unique `targetEnsg` count) and `mechanismCount` (unique normalized `mechanismOfAction` count) from each candidate's deduplicated edges.
   - Batch-fetches molecule profiles (`/molecule.json`) and clinical indications (`/drug_indication.json`).
4. **Stage 4 — Evidence Critic Agent (`server/agents/evidenceCriticAgent.ts` → `pubmedService.ts` + `pubmedClassifierService.ts`):**
   - Queries NCBI PubMed E-utilities (`esearch.fcgi` + `esummary.fcgi`) with rate-limit pacing (`380 ms` default spacing, or `130 ms` with `NCBI_API_KEY`) to retrieve raw hit counts (`totalDrugDiseaseHits`) and citation metadata.
   - Batch-fetches abstracts and `<PublicationType>` metadata in a single `efetch.fcgi?retmode=xml` request across all retrieved PMIDs.
   - Classifies retrieved PMIDs into `ClassifiedPubMedRecord` entries using a fast/lightweight Gemini model (`gemini-3.5-flash-lite` by default) when abstracts are available, automatically falling back to deterministic title/publication-type classification whenever an abstract is missing or Gemini is unavailable.
   - Keeps raw PubMed hit counts (`totalDrugDiseaseHits`) strictly separate from classified direct disease-relevant counts (`directDiseaseRelevantCount`) and off-disease counts (`offDiseaseCount`), preventing off-disease hits or safety-only papers from inflating repurposing categories.
   - Evaluates the deterministic pre-Gemini `CandidateAssessment` (`candidateAssessmentService.ts`) assigning each candidate to one of four priority tiers (`existing_treatment`, `previously_investigated`, `mechanistic_repurposing_hypothesis`, `exploratory_preclinical`) and computing its 5-row Evidence Availability checklist.
   - Assigns one of four transparent rule-based categories (`Established Clinical Precedent in Disease`, `Literature-Supported Repurposing Hypothesis`, `Mechanistic Target-Linked Hypothesis`, `Exploratory Preclinical Link`) and flags black box warnings, withdrawn drugs, indirect mechanisms, safety-only literature, unapproved compounds, and opioid/symptomatic drug classes.
5. **Final Compilation — Program Lead Agent (`geminiService.ts` + `citationValidationService.ts`):**
   - Passes a compact JSON snapshot of the strictly retrieved records (including `ontologyResolution`, 6-dimension target `evidenceProfile`, deterministic `candidateAssessment`, full `edges[]`, and classified PubMed records) to Gemini (`ai.interactions.create`, default model `gemini-helium`, `store: false`, strict JSON schema).
   - Enforces four citation-linked sections (`summaryClaims`, `contradictoryEvidence`, `missingEvidence`, `researchRecommendations`) and runs `validateAndSanitizeSynthesis` to verify every cited `ENSG...`, `CHEMBL...`, `PMID:...`, `MONDO:...`, and `EFO:...` ID against the retrieved run payload, stripping any ungrounded ID before rendering.

---

## 4. Ontology-Based Disease Matching (`OntologyResolution`)

To handle ontology fragmentation in Open Targets (where trait-level `EFO` entries often carry far narrower target coverage than canonical `MONDO` disease nodes), Stage 1/2 records an explicit `OntologyResolution` object on `DiseaseProfile`:

```ts
export type OntologyCrossRefRelation =
  | 'cross_referenced_efo'
  | 'cross_referenced_mondo'
  | 'broader_or_related_term'
  | 'alternate_search_match';

export interface OntologyCrossRef {
  id: string;
  label: string;
  associationCount: number;
  relation: OntologyCrossRefRelation;
}

export interface OntologyResolution {
  primaryId: string;
  primaryLabel: string;
  primaryAssociationCount: number;
  crossRefs: OntologyCrossRef[];
  selectionReason: string;
}
```

### Resolution & UI Surfacing Rules
- **MONDO Preference:** When both `MONDO_*` and `EFO_*` terms match the user query in Open Targets GraphQL, `MONDO` is preferred as `primaryId` whenever it provides broader or comparable disease-level target coverage (e.g., `MONDO_0011382` over `EFO_0700066` for Sickle Cell Anemia). If an `EFO` term provides substantially broader coverage and no comparable `MONDO` entry exists in Open Targets, the higher-coverage term is selected and explained explicitly in `selectionReason`.
- **UI Visibility:** `ontologyResolution` (including `primaryId`, `primaryLabel`, `primaryAssociationCount`, `crossRefs`, and `selectionReason`) is surfaced in both the **Disease Profile header** (`src/components/ExecutiveSummaryPanel.tsx`) and the **Data Provenance** tab (`src/components/ResultsDashboard.tsx`).

---

## 5. 6-Dimension Target Evidence Profiles (`TargetEvidenceProfile`)

To avoid masking single-modality reliance (for example, a target ranked high solely from clinical precedent with zero genetic or experimental evidence), Stage 2 (`openTargetsService.ts` + `targetEvidenceProfileBuilder.ts`) extracts granular Open Targets `datatypeScores`, `datasourceScores`, `subcellularLocations`, Reactome `pathways`, and `tractability` buckets and builds six strictly independent target dimensions on every `BiologicalTarget`:

```ts
export type TargetEvidenceDimensionState =
  | 'strong'
  | 'moderate'
  | 'limited'
  | 'none';

export interface TargetEvidenceDimension {
  /** Discrete categorical state — never collapsed into an arbitrary composite score */
  state: TargetEvidenceDimensionState;
  /** Human-readable discrete status label for this independent dimension */
  label: string;
  /** Concise explanation grounded strictly in retrieved Open Targets data */
  detail: string;
}

export interface TargetEvidenceProfile {
  geneticEvidence: TargetEvidenceDimension;
  molecularEvidence: TargetEvidenceDimension;
  pathwayRelevance: TargetEvidenceDimension;
  clinicalPrecedent: TargetEvidenceDimension;
  tractability: TargetEvidenceDimension;
  evidenceDiversity: TargetEvidenceDimension;
}
```

### Independent Dimension Definitions
1. **`geneticEvidence`:** Evaluates Open Targets `genetic_association`, `genetic_literature`, and `somatic_mutation` datatypes alongside genetic datasources (`Genomics England PanelApp`, `Orphanet`, `Gene Burden`, `ClinVar (EVA)`, `GWAS Credible Sets`, `UniProt Variants`, etc.).
2. **`molecularEvidence`:** Evaluates non-genetic biological/functional modalities (`animal_model`, `rna_expression`, `affected_pathway`) and optional subcellular localization context, explicitly distinguishing experimental/model evidence from `Literature co-mention only`.
3. **`pathwayRelevance`:** Evaluates disease-linked `affected_pathway` support and curated Reactome pathway membership (`target.pathways` + top-level biological systems).
4. **`clinicalPrecedent`:** Separates disease-specific `clinical` / `known_drug` precedent in Open Targets from other-indication clinical tractability buckets (`Approved Drug`, `Advanced Clinical`, `Phase 1 Clinical`).
5. **`tractability`:** Maps positive Open Targets `target.tractability` buckets across Small Molecule (`SM`), Antibody (`AB`), PROTAC (`PR`), and Other Clinical (`OC`) modalities into discrete clinical, preclinical/structural, emerging-modality-only, or unannotated states.
6. **`evidenceDiversity`:** Counts distinct Open Targets evidence datatypes and datasources to distinguish `Multi-modal` (≥ 4 datatypes) and `Cross-modal` (2–3 datatypes) support from `Single-modality` targets.

### Rendering & Navigation Rules
- **No Composite Scoring:** The six dimensions are never collapsed into a single numeric score or weighted average in the backend or UI.
- **Targets & Pathways View (`src/components/TargetLandscapeSection.tsx`):** Renders all six dimensions simultaneously in a structured 3×2 clinical grid for every retrieved target, pairing restrained semantic typography with explicit text labels (no hue-only indicators and no pill badges).
- **Candidate Card Cross-Linking (`src/components/CandidateCard.tsx` + `src/components/ResultsDashboard.tsx`):** Layer 2 of each candidate card displays a concise inline preview of linked target profile states and a `6D profile` action button that switches to the **Targets & Pathways** tab, scrolls directly to `#target-profile-<ensemblId>`, and highlights the selected target card.

---

## 6. Edge-Level Drug–Target Schema & Interaction Terminology

To preserve polypharmacology and multi-subunit target interactions (for example, ribonucleotide reductase inhibitors acting across `RRM1`, `RRM2`, and `RRM2B` in Sickle Cell Anemia), each `RepurposingCandidate` stores an array of `DrugTargetEdge` entries rather than a single overwritten mechanism object:

```ts
export type DrugTargetEdgeSourceType =
  | 'direct_binding_assay'
  | 'curated_mechanism_of_action'
  | 'clinical_precedence'
  | 'literature_co_occurrence'
  | 'inferred_fallback';

export interface DrugTargetEdge {
  /** Deterministic composite key: `${chemblId}:${targetEnsg}:${mechanismOfAction}` */
  edgeId: string;
  chemblId: string;
  targetChemblId: string;
  targetPrefName: string;
  targetSymbol: string;
  targetEnsg: string;
  targetName: string;
  uniprotId: string | null;
  targetAssociationRank: number;
  sourceType: DrugTargetEdgeSourceType;
  mechanismOfAction: string;
  actionType: string | null;
  directInteraction: boolean | null;
  mechanismComment: string | null;
  mechanismRefs: Array<{ refType: string; refId: string; refUrl: string | null }>;
  evidenceDatatypes: string[];
  pathways: string[];
  openTargetsUrl: string;
}
```

### Interaction Terminology Rules (`shared/interactionLabels.ts`)

All edge interaction labels are formatted exclusively through `formatInteractionLabel(edge)` based on `DrugTargetEdge.sourceType`:

| `sourceType` | Displayed Label (`formatInteractionLabel`) | Usage Rule |
| :--- | :--- | :--- |
| `direct_binding_assay` | `Direct binding (assay-verified)` | Strictly reserved for edges backed by an actual binding assay measurement (never assigned to `/mechanism.json` records). |
| `curated_mechanism_of_action` | `Curated MoA (ChEMBL mechanism)` | Assigned to curated drug mechanism records retrieved from ChEMBL `/mechanism.json`. |
| `clinical_precedence` | `Clinical precedence (non-assay)` | Assigned to target links inferred solely from clinical trial or approval records without assay proof. |
| `literature_co_occurrence` | `Literature co-occurrence only` | Assigned when target links derive only from text-mining or literature co-mentions. |
| `inferred_fallback` | `Unverified / fallback record` | Assigned when a retrieved record lacks curated mechanism provenance. |

Both the candidate UI (`CandidateCard.tsx`) and the Gemini synthesis prompt (`geminiService.ts`) consume `formatInteractionLabel(edge)` and forbid blanket `"Direct binding"` claims for non-assay edges.

### Candidate-Level Derived Counts & UI Display
- **`candidate.edges`:** Deduplicated by `edgeId` within each `chemblId` group and ordered by Open Targets `targetAssociationRank`, then `targetSymbol`, then `mechanismOfAction`.
- **`candidate.targetCount`:** Count of distinct `targetEnsg` identifiers across `candidate.edges`.
- **`candidate.mechanismCount`:** Count of distinct `mechanismOfAction` descriptions across `candidate.edges`.
- **Candidate Card UI (`src/components/CandidateCard.tsx`):** Displays `targetCount` and `mechanismCount` in the candidate header and lists all edges in `candidate.edges` (showing the first 2 edges by default with an inline expand/collapse toggle when `candidate.edges.length > 2`).

---

## 7. PubMed Evidence Classification (`ClassifiedPubMedRecord`)

Raw PubMed title/abstract search hit counts frequently include off-disease papers, reviews, or adverse-event case reports. Stage 4 (`evidenceCriticAgent.ts` + `pubmedClassifierService.ts`) classifies every retrieved PMID into a structured `ClassifiedPubMedRecord`:

```ts
export type PubMedDiseaseMatch =
  | 'direct'
  | 'related_condition'
  | 'off_target'
  | 'unclear';

export type PubMedEvidenceClass =
  | 'clinical_trial_or_interventional'
  | 'observational_disease_cohort'
  | 'safety_or_adverse_event'
  | 'preclinical_or_mechanistic'
  | 'review_or_editorial'
  | 'off_disease_or_unrelated';

export interface ClassifiedPubMedRecord {
  pmid: string;
  title: string;
  journal: string;
  year: string;
  authors: string[];
  doi: string | null;
  pubmedUrl: string;
  queryScope: 'drug_and_disease' | 'target_and_disease';
  hasAbstract: boolean;
  diseaseMatch: PubMedDiseaseMatch;
  evidenceClass: PubMedEvidenceClass;
  rationale: string;
  classificationMethod: 'gemini' | 'deterministic_fallback';
}
```

### Classification & Separation Rules
- **Lightweight Model + Deterministic Fallback:** Abstracts and `<PublicationType>` metadata are fetched in one batched `efetch.fcgi` XML request per workflow run. Records with abstracts are classified in a single batched call to `config.gemini.classifierModel` (`gemini-3.5-flash-lite`, `thinking_level: "minimal"`, `store: false`). Any record lacking an abstract (or whenever Gemini is unavailable) is classified deterministically using title, journal, and PubMed publication-type rules (`classificationMethod: 'deterministic_fallback'`).
- **Separated Counts:** `candidate.literature` maintains `totalDrugDiseaseHits` (raw PubMed `esearch` count) separately from `directDiseaseRelevantCount` (classified `drug_and_disease` records with `diseaseMatch === 'direct'` and `evidenceClass !== 'off_disease_or_unrelated'`) and `offDiseaseCount` (records where `diseaseMatch === 'off_target'` or `evidenceClass === 'off_disease_or_unrelated'`).
- **Evidence Guardrails & UI Flagging:** Candidates only qualify for `Literature-Supported Repurposing Hypothesis` when classified direct disease-relevant non-safety records exist. Candidate literature views (`CandidateCard.tsx`) display raw hit counts alongside direct disease-relevant and off-disease counts, and explicitly flag off-disease papers as excluded from direct efficacy support.

---

## 8. Deterministic Candidate Prioritization & 5-Row Availability Checklist (`CandidateAssessment`)

To guarantee that candidate tiering and evidence availability never depend on LLM non-determinism, Stage 4 (`server/services/candidateAssessmentService.ts`) computes `candidate.candidateAssessment` strictly **before** Gemini runs:

### Four Deterministic Priority Tiers (`CandidatePriorityTier`)
| Tier Key | Display Label | Assignment Rule |
| :--- | :--- | :--- |
| `existing_treatment` | `Existing Treatment` | Approved (Phase 4) in ChEMBL with explicit indication match to the selected disease and no market withdrawal flag. |
| `previously_investigated` | `Previously Investigated` | Prior clinical trial/investigation or market withdrawal linked to the selected disease without current active Phase 4 approval. |
| `mechanistic_repurposing_hypothesis` | `Mechanistic Repurposing Hypothesis` | Approved (Phase 4) or clinical-stage (Phase 2–3) in another indication with a verified ChEMBL edge to a disease-associated target. |
| `exploratory_preclinical` | `Exploratory Preclinical` | Preclinical / Phase 0–1 or tool compound without established clinical precedent. |

### 5-Row Evidence Availability Checklist
Every candidate card (`src/components/CandidateCard.tsx`) renders a 5-row structured checklist using five discrete statuses (`"Retrieved" | "Limited" | "Not established" | "None found" | "Requires review"`):
1. **Drug–target mechanism:** `Retrieved` for curated/assay direct ChEMBL MoA edges; `Limited` for indirect/fallback edges; `None found` if absent.
2. **Target–disease association:** `Retrieved` for multi-modal or genetic/experimental Open Targets support; `Limited` for single-modality targets; `None found` if unmapped.
3. **Disease-specific literature:** `Retrieved` when classified direct disease-relevant drug–disease PMIDs exist; `Limited` for related-condition or target-only context; `None found` when absent or all off-disease.
4. **Clinical precedent:** `Retrieved` for `existing_treatment`; `Limited` for `previously_investigated`; `Not established` for other-indication repurposing or preclinical compounds.
5. **Safety concerns:** Surfaces `Requires review` whenever a Black Box Warning, Withdrawn flag, classified `safety_or_adverse_event` PubMed record, or opioid/symptomatic class flag is present; `Limited` for unapproved compounds; `None found` when no boxed/withdrawal/adverse-event flag was retrieved.

---

## 9. Evidence-Linked Gemini Synthesis & Post-Validation Citation Guard

Stage 4/Final Compilation (`server/services/geminiService.ts`) enforces a strict structured JSON schema containing four required citation-linked sections stored on `executiveSummary.evidenceLinkedSynthesis`:

```ts
export interface EvidenceLinkedSynthesis {
  summaryClaims: Array<{ claim: string; citations: string[] }>;
  contradictoryEvidence: Array<{ topic: string; conflict: string; citations: string[] }>;
  missingEvidence: Array<{ gap: string; citations: string[] }>;
  researchRecommendations: Array<{ action: string; rationale: string; citations: string[] }>;
  validation: {
    totalCitationsChecked: number;
    verifiedCitationCount: number;
    strippedUngroundedCitations: string[];
    itemsFlaggedCount: number;
  };
}
```

### Post-Validation Guard (`server/services/citationValidationService.ts`)
- Builds an exact allowlist of retrieved identifiers from the active run (`ENSG...`, `CHEMBL...`, `PMID:...`, `MONDO:...` / `MONDO_...`, `EFO:...` / `EFO_...`).
- Verifies every citation entry in `citations[]` and scans inline text strings across all four sections.
- Strips any ungrounded or hallucinated ID before rendering, records it in `validation.strippedUngroundedCitations`, and logs a warning plus a report-level notice if any citation was pruned.
- Validated citation IDs render in `ExecutiveSummaryPanel.tsx` as clickable external verification links to Open Targets, ChEMBL, and PubMed alongside the verified/stripped audit count.

---

## 10. Session Knowledge Graph & Interactive Target–Drug Network (P2.1)

To give researchers an interactive, provenance-preserving view of the disease–target–drug–safety landscape without introducing an external graph database, `shared/sessionKgBuilder.ts` exports a pure deterministic builder `buildSessionKG(runResult: AnalysisReport): SessionKnowledgeGraph` computed strictly in memory from the active run's P0/P1 JSON payload.

### Schema (`shared/types.ts`)

```ts
export type SessionKGNodeType =
  | 'Disease'
  | 'Target'
  | 'Pathway'
  | 'Drug'
  | 'Publication'
  | 'SafetyFlag';

export type SessionKGPredicate =
  | 'ASSOCIATED_WITH'
  | 'PARTICIPATES_IN'
  | 'TARGETS_WITH_MOA'
  | 'INDICATED_FOR'
  | 'SUPPORTED_BY'
  | 'HAS_SAFETY_FLAG';

export interface SessionKGNode {
  id: string;
  type: SessionKGNodeType;
  label: string;
  subtitle?: string;
  sourceDb: 'Open Targets' | 'ChEMBL' | 'PubMed';
  externalUrl?: string;
  metadata: Record<string, unknown>;
}

export interface SessionKGEdge {
  id: string;
  source: string;
  target: string;
  predicate: SessionKGPredicate;
  label: string;
  sourceDb: 'Open Targets' | 'ChEMBL' | 'PubMed';
  evidenceType: string;
  sourceType?: DrugTargetEdgeSourceType;
  metadata?: Record<string, unknown>;
}

export interface SessionKnowledgeGraph {
  runId: string;
  generatedAt: string;
  nodes: SessionKGNode[];
  edges: SessionKGEdge[];
  stats: {
    nodeCount: number;
    edgeCount: number;
    nodeCountsByType: Record<SessionKGNodeType, number>;
    edgeCountsByPredicate: Record<SessionKGPredicate, number>;
  };
}
```

### Predicate Definitions & Grounding Rules

| Predicate | Direction | `sourceDb` | Grounding & Visual Encoding |
| :--- | :--- | :--- | :--- |
| `ASSOCIATED_WITH` | `Disease → Target` | Open Targets | Top disease-associated genes from Stage 2 with Open Targets evidence diversity label. Rendered as solid deep-teal curves. |
| `PARTICIPATES_IN` | `Target → Pathway` | Open Targets | Reactome pathway memberships from Stage 2 (`target.pathways`). Optional toggle pill in the Network view; solid cyan edges. |
| `TARGETS_WITH_MOA` | `Drug → Target` | ChEMBL | Preserves **every** multi-target / multi-mechanism `DrugTargetEdge` from `candidate.edges` keyed by `moa:${edge.edgeId}` with `evidenceType = formatInteractionLabel(edge)`. Rendered **solid** for `curated_mechanism_of_action` / `direct_binding_assay` and **dashed** for `clinical_precedence` / `literature_co_occurrence` / `inferred_fallback`. |
| `INDICATED_FOR` | `Drug → Disease` | ChEMBL | Emitted for `existing_treatment` and `previously_investigated` candidates with explicit disease indication or clinical precedent. Rendered as dashed clinical-precedence arcs. |
| `SUPPORTED_BY` | `Drug → Publication` | PubMed | Connects each drug to deduplicated `Publication` nodes (`pub:PMID:<pmid>`) from `candidate.literature.classifiedRecords`, preserving `diseaseMatch` and `evidenceClass`. Surfaced as clickable PubMed links in the inspector drawer. |
| `HAS_SAFETY_FLAG` | `Drug → SafetyFlag` | ChEMBL / PubMed | Connects drugs to canonical `SafetyFlag` nodes derived from ChEMBL black-box / withdrawn flags and Stage 4 critic risk flags. Optional toggle pill in the Network view; amber/rose tinted nodes and dashed edges. |

### Interactive Network Screen (`src/components/EvidenceNetworkView.tsx`)
- Displays a compact top summary strip reporting `stats.nodeCount`, `stats.edgeCount`, and per-predicate counts directly from `buildSessionKG(report)`.
- Renders an interactive tripartite SVG layout (`Disease → Target → Drug`) with optional toggle pills to show/hide `Pathway` and `SafetyFlag` columns, plus drugged-target and deterministic 4-tier filters.
- Clicking any node highlights its immediate 1-hop neighborhood and populates the right-side inspector drawer with linked KG edges, 6-dimension target profile badges, ChEMBL mechanisms, safety flags, clickable PMIDs, and deep links to the `Targets & Pathways` and `Candidates` screens.

---

## 11. Candidate Comparison (P2.2) & Reproducible Export / Analysis History (P2.3)

### Side-by-Side Candidate Comparison Matrix (P2.2)
- **Selection UX (`CandidateCard.tsx` + `ResultsDashboard.tsx`):** Every candidate card in the `Candidates` screen includes a `"Compare"` checkbox supporting 2 to 4 simultaneous selections (disabling additional checkboxes at 4). A sticky bottom bar (`Compare Selected (X)`) displays selected drug chips, a Clear control, and opens `CandidateComparisonModal.tsx`.
- **Comparison Matrix Dimensions (`src/components/CandidateComparisonModal.tsx`):** Compares selected candidates strictly on retrieved P0/P1 evidence without composite numeric scoring:
  1. **Priority Tier & Phase:** Deterministic 4-tier badge (`Existing Treatment`, `Previously Investigated`, `Mechanistic Repurposing Hypothesis`, `Exploratory Preclinical`), ChEMBL `maxPhase`, and tier rationale.
  2. **Safety Flags:** Black Box Warnings, Withdrawn Drug flags, and Stage 4 critic risk flags.
  3. **Edge & Target Counts:** Total `edges.length`, unique `targetCount`, unique `mechanismCount`, and target gene symbol chips.
  4. **6-Dimension Target Evidence Profile Summary:** Displays all six independent Open Targets dimensions (`Genetic`, `Molecular`, `Pathway`, `Clinical`, `Tractability`, `Diversity`) across each candidate's linked targets using discrete status pills.
  5. **MoA / Action Type:** Lists every preserved `DrugTargetEdge` with `mechanismOfAction`, `actionType`, and verified `formatInteractionLabel(edge)` terminology.
  6. **PubMed Evidence (Direct Disease-Relevant vs. Raw Hits):** Separates `directDiseaseRelevantCount` / classified count from raw `totalDrugDiseaseHits` and `offDiseaseCount`, linking directly to top direct PMIDs.
  7. **5-Row Evidence Availability Checklist:** Compares discrete availability statuses across all five rows.

### Reproducible Research Report Export (P2.3)
- **JSON Export Bundle (`src/services/reportPersistence.ts`):** Available via `"Export JSON"` in both the top Header (when a report is loaded) and the `Provenance` screen. Emits a downloadable JSON file with **`schemaVersion: "drugnova.run.v2"`** containing:
  - `schemaVersion` (`"drugnova.run.v2"`), `exportedAt`, `runId`, `generatedAt`
  - `disease` and `ontologyResolution`
  - `targetProfiles` (all retrieved Open Targets genes + 6-dimension `evidenceProfile` + Reactome pathways + tractability)
  - `candidateAssessments` (all ChEMBL multi-target edges, deterministic 4-tier assessments, 5-row checklists, classified PubMed records, safety flags, and Gemini appraisals)
  - `executiveSummary` (including citation-validated 4-section `evidenceLinkedSynthesis`)
  - `sessionKG` (full deterministic `SessionKnowledgeGraph` nodes, edges, and stats)
  - `provenance` (`stages`, `audits`, `warnings`)
- **Print / Save PDF:** Available via `"Print / Save PDF"` in the Header and `Provenance` screen, paired with `@media print` rules in `src/index.css` that hide interactive navigation chrome, sticky comparison bars, and dropdown menus for clean browser PDF output.

### Client-Side Analysis History (`localStorage`)
- **Keying & Storage Schema (`src/services/reportPersistence.ts`):**
  - Index key: `drugnova.history.index.v1` storing up to 12 `SavedRunSummary` metadata entries sorted newest-first (`storageKey`, `runId`, `diseaseId`, `diseaseName`, `generatedAt`, `targetCount`, `candidateCount`, `edgeCount`, `directPmidCount`).
  - Run payload key: `drugnova.run.<runId>::<diseaseId>::<generatedAt>` storing the full serialized `AnalysisReport`.
  - Quota protection: Automatically evicts the oldest saved run(s) if browser `localStorage` quota is exceeded.
- **Instant Switching UI (`src/components/RunHistoryMenu.tsx`):** Surfaced as a quick-switch bar + compact `"History"` dropdown in **Workspace** and in **Provenance**, restoring saved runs synchronously from `localStorage` with zero external API calls and supporting single-run deletion or full cache clearing.

---

## 12. Configuration & Security

All configuration is centralized in `server/config.ts` and read from server environment variables (documented in `.env.example`):

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for AI classification & synthesis) | — | Server-side Gemini API authentication (never exposed to browser) |
| `GEMINI_MODEL` | No | `gemini-helium` | Gemini model ID for grounded evidence synthesis |
| `GEMINI_CLASSIFIER_MODEL` | No | `gemini-3.5-flash-lite` | Lightweight Gemini model ID for Stage 4 PubMed classification |
| `NCBI_API_KEY` | No | `""` | Optional NCBI E-utilities key for higher PubMed rate limits |
| `PORT` | No | `3000` | Express server port |

### Security Controls
- **Server-Side Secret Boundary:** `@google/genai` and all external biomedical API calls execute strictly on the Node.js server; `server/logger.ts` automatically redacts sensitive key fields.
- **Input Validation & Allowlisted Hosts:** Ontology IDs are validated against strict regex patterns, numeric limits are clamped, and external service URLs are fixed in `server/config.ts`.
- **Safe Link Rendering:** External links (`Open Targets`, `ChEMBL`, `PubMed`) are restricted to verified `https://` URLs with `rel="noopener noreferrer"`.
