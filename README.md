# DrugNova
### AI-Assisted Disease-to-Drug Repurposing Research Platform

DrugNova is an AI-assisted drug repurposing research platform that investigates potential therapeutic opportunities by connecting **disease biology, molecular targets, existing drugs, and published scientific literature**.

Instead of treating drug repurposing as a simple disease–drug search, DrugNova follows a structured, evidence-driven workflow:

**Disease → Biological Targets → Existing Drugs → Literature Evidence → Repurposing Assessment**

It combines live biomedical data from [Open Targets](https://platform.opentargets.org/), [ChEMBL](https://www.ebi.ac.uk/chembl/), and [PubMed](https://pubmed.ncbi.nlm.nih.gov/) with evidence-grounded interpretation using Google's Gemini models.

The goal is to make early-stage drug repurposing research more transparent, traceable, and reproducible.

---

## Why DrugNova?

Drug repurposing can reduce the time and cost associated with discovering new therapeutic applications for existing compounds. However, identifying a plausible candidate requires connecting several different types of evidence:

- Is the biological target associated with the disease?
- Is there an established drug–target relationship?
- Has the drug been investigated in the disease before?
- Does published literature support the proposed relationship?
- What evidence is still missing, and what limitations should be considered?

These questions are often investigated across disconnected databases and publications.

DrugNova brings these evidence layers into a single workflow, helping researchers move from a disease-level query to an organized, explainable set of repurposing hypotheses.

## How It Works

DrugNova uses a sequential, four-stage workflow coordinated by a Program Lead Agent. Each stage retrieves or evaluates specific evidence before the next stage proceeds.

### 1. Disease Intelligence — Open Targets

The workflow begins with a disease query.

- Resolves disease terminology using ontology identifiers, including MONDO and EFO.
- Cross-references related ontology entries.
- Retrieves associated biological targets.
- Collects target association evidence, pathways, subcellular locations, and tractability information.

This establishes the biological context for the investigation.

### 2. Drug–Target Mapping — ChEMBL

The identified targets are mapped to existing drugs and compounds using ChEMBL.

- Resolves target identifiers using UniProt accessions.
- Retrieves curated drug–target mechanisms.
- Collects molecule information and available clinical indications.
- Preserves multiple target and mechanism relationships for individual compounds.

This stage identifies compounds with known pharmacological relationships to the disease-associated targets.

### 3. Literature Investigation — PubMed

DrugNova investigates the scientific literature surrounding the disease and retrieved compounds.

- Retrieves relevant PubMed records and publication metadata.
- Fetches available abstracts and publication types.
- Classifies literature by disease relevance and evidence category.
- Separates direct disease-related findings from unrelated, indirect, or safety-focused publications.
- Identifies existing clinical precedent and potential safety concerns.

A raw PubMed search-hit count is not treated as proof of therapeutic efficacy.

### 4. Evidence Synthesis — Gemini

Gemini interprets the collected evidence and generates a structured research synthesis.

The synthesis includes:

- Summary claims linked to retrieved evidence.
- Contradictory or conflicting evidence.
- Missing evidence and research gaps.
- Suggested directions for further investigation.

A citation-validation layer checks generated biomedical identifiers against the retrieved dataset before the synthesis is presented.

---

## Scientific Evidence Framework

DrugNova is designed around a central principle: **a drug–target interaction is not the same as evidence that a drug treats a particular disease.**

The platform keeps three evidence layers distinct:

| Evidence layer | What it establishes |
|---|---|
| Drug–Target Relationship | Whether a compound has a documented pharmacological relationship with a molecular target. |
| Target–Disease Association | Whether a biological target is associated with the disease. |
| Disease-Specific Literature | Whether published research provides evidence of the drug being investigated in the disease context. |

### Target Evidence Profiles

Rather than combining different biological evidence types into an arbitrary numerical score, DrugNova presents six independent target evidence dimensions:

1. Genetic Evidence
2. Molecular Evidence
3. Pathway Relevance
4. Clinical Precedent
5. Tractability
6. Evidence Diversity

Each dimension is represented using categorical evidence states and an explanation grounded in retrieved data.

### Candidate Assessment

Drug candidates are evaluated using a deterministic, rule-based assessment before Gemini generates its interpretation.

Candidates are classified into four research-priority tiers:

- **Existing Treatment:** Evidence of established use in the disease.
- **Previously Investigated:** Existing disease-specific investigation or clinical precedent.
- **Mechanistic Repurposing Hypothesis:** A documented drug–target relationship with relevant disease biology, but without sufficient disease-specific therapeutic evidence.
- **Exploratory Preclinical:** An early-stage or exploratory connection requiring further investigation.

The assessment also considers evidence availability, indirect mechanisms, withdrawn compounds, and relevant safety flags.

These classifications are research-prioritization categories, not clinical recommendations.

---

## System Architecture

DrugNova uses a React frontend and a TypeScript/Express backend.

```text
                         USER
                           |
                           v
                  React Frontend
                           |
                           v
                  Express API Server
                           |
                           v
                 Program Lead Agent
                           |
             +-------------+-------------+
             |             |             |
             v             v             v
       Biology Agent  Repurposing Agent  Evidence Critic
             |             |             |
             v             v             v
        Open Targets    ChEMBL          PubMed
             |             |             |
             +-------------+-------------+
                           |
                           v
                  Evidence Compilation
                           |
                           v
                  Gemini AI Synthesis
                           |
                           v
                Citation Validation Layer
                           |
                           v
                 Structured Research Report
                           |
                           v
                    React Dashboard
```

The workflow executes sequentially rather than relying on uncontrolled autonomous agent loops. Progress and stage updates are streamed to the frontend using Server-Sent Events (SSE).

### Technology Stack

| Component | Technology |
|---|---|
| Frontend | React 19, TypeScript |
| Build Tool | Vite |
| Styling | Tailwind CSS |
| Backend | Node.js, Express, TypeScript |
| AI Orchestration and Synthesis | Google Gemini via `@google/genai` |
| Disease and Target Intelligence | Open Targets Platform |
| Drug and Mechanism Data | ChEMBL REST API |
| Scientific Literature | NCBI PubMed E-utilities |
| Data Representation | TypeScript interfaces and session knowledge graph |
| Persistence | Browser localStorage and JSON export |

---

## Key Features

- **Ontology-aware disease resolution:** Cross-references disease terminology using MONDO and EFO identifiers.
- **Biological target exploration:** Retrieves disease-associated targets, pathways, and supporting evidence.
- **Drug–target relationship mapping:** Identifies existing compounds and their documented mechanisms.
- **Literature classification:** Distinguishes disease-relevant publications from unrelated or safety-focused records.
- **Evidence-based candidate assessment:** Uses transparent rules rather than opaque composite repurposing scores.
- **AI-assisted research synthesis:** Uses Gemini to interpret retrieved evidence and identify research gaps.
- **Citation validation:** Checks generated biomedical identifiers against retrieved records.
- **Interactive evidence network:** Represents relationships between diseases, targets, drugs, and literature in a session knowledge graph.
- **Candidate comparison:** Supports side-by-side comparison of multiple drug candidates.
- **Run history:** Saves completed analyses locally for later review.
- **Exportable research reports:** Supports structured JSON export for reproducibility and downstream analysis.

---

## Getting Started

### Prerequisites

- Node.js (a version compatible with the installed Vite and TypeScript dependencies)
- npm
- A Google Gemini API key

Optional:
- NCBI API key for higher PubMed E-utilities request limits.

### 1. Clone the Repository

```bash
git clone https://github.com/kedarharshita-lang/DrugNovaAIStudio.git
cd DrugNovaAIStudio
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file in the project root using `.env.example` as a template.

```env
GEMINI_API_KEY=your_gemini_api_key

# Optional model overrides
GEMINI_MODEL=gemini-helium
GEMINI_CLASSIFIER_MODEL=gemini-3.5-flash-lite

# Optional: NCBI API key for higher PubMed rate limits
NCBI_API_KEY=

# Optional: Application URL when deployed
APP_URL=
```

Keep API keys private. Do not commit your `.env` file or expose server-side credentials in frontend code.

When running through Google AI Studio, configure the required secrets through the AI Studio environment instead.

### 4. Start the Application

```bash
npm run dev
```

The development server starts on the configured local port (3000 by default).

Open:

```text
http://localhost:3000
```

### 5. Production Build

To generate the frontend production build:

```bash
npm run build
```

To run the TypeScript checks:

```bash
npm run lint
```

---

## External Data Sources

DrugNova uses publicly accessible biomedical resources:

| Resource | Purpose | Website |
|---|---|---|
| Open Targets Platform | Disease associations, targets, pathways, and tractability | https://platform.opentargets.org/ |
| ChEMBL | Drug molecules, target mechanisms, and indications | https://www.ebi.ac.uk/chembl/ |
| NCBI PubMed | Biomedical literature and publication metadata | https://pubmed.ncbi.nlm.nih.gov/ |
| Google Gemini | Evidence interpretation and research synthesis | https://ai.google.dev/ |

Data availability, API response times, and rate limits depend on the external services.

## Limitations and Responsible Use

DrugNova is an early-stage research-support platform. Its outputs are intended to help investigate and prioritize potential drug repurposing hypotheses.

- A documented drug–target interaction does not establish therapeutic efficacy.
- A target–disease association does not establish that modulating the target will benefit patients.
- Literature classification and AI-generated synthesis may contain errors and require human review.
- Missing evidence should not be interpreted as evidence of no biological relationship.
- Candidate classifications are research-prioritization labels, not validated clinical rankings.
- DrugNova does not provide medical advice, prescribe treatments, or establish clinical safety or efficacy.

All findings should be independently verified against the original biomedical sources and relevant experimental or clinical evidence.

## Project Status

DrugNova is under active development. The current implementation focuses on an evidence-grounded disease-to-target-to-drug workflow, literature investigation, candidate assessment, and structured AI-assisted synthesis.

Future extensions may explore additional biological prediction and validation tools where they provide a scientifically justified contribution to the workflow.

## License

No license has been specified yet. Unless a license is added to this repository, the source code should not be assumed to be available for unrestricted reuse or redistribution.

---

**DrugNova — From disease biology to evidence-backed drug repurposing hypotheses.**
