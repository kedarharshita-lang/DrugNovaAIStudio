# DrugNova — System Architecture & Design Documentation

## 1. Overview

**DrugNova** is an AI-assisted drug repurposing research platform that executes a transparent, verifiable disease-to-target-to-drug-to-literature pipeline. It combines live biomedical data retrieval from **Open Targets**, **ChEMBL**, and **PubMed** with grounded interpretation from **Gemini** via the server-side `@google/genai` Interactions API.

### Scientific Integrity Principles
- **Strict Fact vs. Interpretation Separation:** Retrieved biological records (genes, UniProt IDs, ChEMBL mechanisms, clinical phases, drug indications, and PubMed PMIDs) are displayed with direct source attribution and external verification links. Gemini-generated synthesis is isolated in dedicated interpretation sections.
- **No Fabricated Biology or Scores:** DrugNova never invents genes, drug-target links, citations, or arbitrary numeric "repurposing scores." Instead, it applies transparent, rule-based evidence categories with written rationales.
- **Three-Layer Evidence Distinction:** Every candidate drug clearly separates:
  1. *Established Drug–Target Relationship* (ChEMBL mechanism of action — proves pharmacological target activity, not efficacy in the target disease).
  2. *Target–Disease Biological Association* (Open Targets evidence modalities & Reactome pathways).
  3. *Published Repurposing Literature* (PubMed E-utilities citations with direct `drug + disease` vs. `target + disease context only` labeling).
- **Graceful Degradation:** If an external API times out or Gemini is unavailable, DrugNova surfaces explicit audit warnings rather than silently substituting simulated records.

---

## 2. Module Architecture

```text
/
├── Design.md                              # System architecture & integration specification
├── server.ts                              # Express server entry point (port 3000) + Vite middleware
├── shared/
│   └── types.ts                           # Shared TypeScript contracts across backend & frontend
├── server/
│   ├── config.ts                          # Centralized configuration, allowlisted API URLs, timeouts & presets
│   ├── logger.ts                          # Structured JSON logger with automatic secret redaction
│   ├── services/
│   │   ├── httpClient.ts                  # Timeout-enforced fetch wrapper with bounded exponential backoff
│   │   ├── openTargetsService.ts          # Open Targets Platform GraphQL API v4 integration
│   │   ├── chemblService.ts               # EMBL-EBI ChEMBL REST API integration
│   │   ├── pubmedService.ts               # NCBI PubMed E-utilities integration with rate-limit pacing
│   │   └── geminiService.ts               # Server-side @google/genai Interactions API synthesis
│   ├── agents/
│   │   ├── biologyAgent.ts                # Stage 2: Open Targets disease verification & targets
│   │   ├── repurposingAgent.ts            # Stage 3: ChEMBL target-to-drug mechanisms & indications
│   │   ├── evidenceCriticAgent.ts         # Stage 4: PubMed citation audit, categorization & risk flags
│   │   └── programLeadAgent.ts            # Stage 1 & Compilation: Sequential coordinator & SSE emitter
│   └── routes/
│       └── analysisRoutes.ts              # Express routes (/api/health, /api/diseases/*, /api/analysis/run)
└── src/
    ├── index.css                          # Tailwind CSS v4 & typography variables
    ├── App.tsx                            # Root workspace coordinating SSE streaming and UI states
    ├── services/
    │   └── apiClient.ts                   # Browser client communicating strictly with /api/*
    └── components/
        ├── Header.tsx                     # 3-zone top navigation bar
        ├── DiseaseSearchPanel.tsx         # Disease input (pre-filled Sickle Cell Anemia), live search & run bar
        ├── WorkflowProgress.tsx           # Live 4-stage sequential agent tracker
        ├── ExecutiveSummaryPanel.tsx      # Disease verification + Retrieved Facts vs. Gemini Interpretation
        ├── CandidateCard.tsx              # 3-layer evidence card, risk flags, PMIDs & Gemini appraisal
        ├── TargetLandscapeSection.tsx     # Open Targets gene, pathway & tractability table
        └── ResultsDashboard.tsx           # Tabbed results view, category filters & data provenance audit
```

---

## 3. Sequential Workflow & Data Flow

Rather than running four uncontrolled autonomous loops, DrugNova executes four deterministic, auditable workflow stages coordinated by `programLeadAgent.ts` and streamed live to the React UI over Server-Sent Events (`POST /api/analysis/run?stream=true`):

1. **Stage 1 — Program Lead Agent (`server/agents/programLeadAgent.ts`):**
   - Validates input disease name, optional EFO/MONDO identifiers, and bounded target/candidate limits.
   - Initializes run tracking and emits initial stage states.
2. **Stage 2 — Biology Agent (`server/agents/biologyAgent.ts` → `openTargetsService.ts`):**
   - Queries `https://api.platform.opentargets.org/api/v4/graphql`.
   - For Sickle Cell Anemia, cross-verifies `MONDO_0011382` ("sickle cell disease", >1,600 associated targets) alongside `EFO_0700066` ("sickle cell disease and related diseases"), selecting the fuller ontology node while recording both IDs transparently.
   - Extracts top associated human targets, SwissProt UniProt accessions, Open Targets evidence modalities (`genetic_association`, `known_drug`, `literature`, `animal_model`, etc.), Reactome pathways, and tractability metadata.
3. **Stage 3 — Repurposing Agent (`server/agents/repurposingAgent.ts` → `chemblService.ts`):**
   - Resolves UniProt accessions to human ChEMBL targets (`/target.json`).
   - Paginates curated drug mechanisms (`/mechanism.json`), prioritizing approved (Phase 4) and late-stage clinical molecules across diverse targets.
   - Batch-fetches molecule profiles (`/molecule.json` for approval year, molecule type, administration route, black box warnings, and withdrawn status) and clinical indications (`/drug_indication.json`).
4. **Stage 4 — Evidence Critic Agent (`server/agents/evidenceCriticAgent.ts` → `pubmedService.ts`):**
   - Queries NCBI PubMed E-utilities (`esearch.fcgi` + `esummary.fcgi`) with rate-limit pacing (`380 ms` default spacing, or `130 ms` with `NCBI_API_KEY`).
   - Searches direct `"drug"[Title/Abstract] AND "disease"[Title/Abstract]` hits; when none exist, optionally retrieves `target + disease` biology references explicitly labeled as *Target–Disease Biology Context Only*.
   - Assigns one of four transparent rule-based categories:
     - `Established Clinical Precedent in Disease`
     - `Literature-Supported Repurposing Hypothesis`
     - `Mechanistic Target-Linked Hypothesis`
     - `Exploratory Preclinical Link`
   - Flags black box warnings, withdrawn drugs, indirect mechanisms, unapproved compounds, and opioid/symptomatic drug classes.
5. **Final Compilation — Program Lead Agent (`geminiService.ts`):**
   - Passes a compact JSON snapshot of the strictly retrieved records to Gemini (`ai.interactions.create`, default model `gemini-helium`, `store: false`, structured JSON schema).
   - Populates `executiveSummary.geminiOverview`, `geminiScientificCaveats`, and per-candidate `geminiInterpretation` fields strictly separated from retrieved database facts.

---

## 4. Configuration & Security

All configuration is centralized in `server/config.ts` and read from server environment variables (documented in `.env.example`):

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for AI synthesis) | — | Server-side Gemini API authentication (never exposed to browser) |
| `GEMINI_MODEL` | No | `gemini-helium` | Gemini model ID for grounded evidence synthesis |
| `NCBI_API_KEY` | No | `""` | Optional NCBI E-utilities key for higher PubMed rate limits |
| `PORT` | No | `3000` | Express server port |

### Security Controls
- **Server-Side Secret Boundary:** `@google/genai` and all external biomedical API calls execute strictly on the Node.js server; `server/logger.ts` automatically redacts sensitive key fields.
- **Input Validation & Allowlisted Hosts:** Ontology IDs are validated against strict regex patterns, numeric limits are clamped, and external service URLs are fixed in `server/config.ts`.
- **Safe Link Rendering:** External links (`Open Targets`, `ChEMBL`, `PubMed`) are restricted to verified `https://` URLs with `rel="noopener noreferrer"`.
