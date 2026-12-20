# DrugNova

**A disease-agnostic, evidence-grounded translational drug repurposing workbench connecting seven live, zero-auth biomedical APIs into a single traceable workflow.**

Rather than asking an LLM to brainstorm drugs and invent opaque confidence scores, DrugNova separates **deterministic biomedical retrieval** from **AI synthesis**. It executes a structured 4-stage pipeline across **Open Targets, Reactome, AlphaFold DB v6, ChEMBL, PubMed, and ClinicalTrials.gov v2**, verifies every cited identifier (`ENSG`, `CHEMBL`, `PMID`, `NCT`) against retrieved payloads, and compiles each run into an interactive, reproducible **Session Knowledge Graph**.

---

## Key Scientific & Engineering Highlights

* **Ontology Resolution:** Cross-references `MONDO` and `EFO` disease identifiers (e.g., selecting `MONDO_0011382` with 1,643 disease–target associations over `EFO_0700066` with 18 direct targets) so downstream discovery isn't starved.
* **6-Dimension Target Evidence Profiles:** Displays independent evidence dimensions (genetic association, somatic mutations, known drugs, pathways, literature, animal models) without collapsing them into arbitrary composite scores.
* **Multi-Edge Polypharmacology & Honest Terminology:** Preserves all `DrugTargetEdge[]` relationships from ChEMBL so drugs never lose secondary targets, and distinguishes curated mechanism-of-action annotations from direct binding assays.
* **Live Clinical Trials (ClinicalTrials.gov API v2):** Surfaces `NCT` study counts, phases, and recruitment statuses (`RECRUITING`, `COMPLETED`, `TERMINATED`, `WITHDRAWN`) on candidate cards, in the comparison matrix, and as `IN_TRIAL_FOR` graph edges.
* **AlphaFold DB v6 & Lazy 3Dmol.js Structure Preview:** Fetches current v6 metadata (`entryId`, `sequenceStart–sequenceEnd`, mean pLDDT `globalMetricValue`, and verified `https://*.ebi.ac.uk` CIF/PDB downloads) with a collapsed-by-default **3D View (Apo)** toggle explicitly labeled *"Predicted apo structure (no docked ligand/binding pose)"*.
* **2D Compound Structure Toggle:** Collapsed-by-default on-demand **2D Structure** preview proxying ChEMBL SVG depictions for small molecules, with graceful fallbacks for biologics, antibodies, and gene therapies.
* **Reactome Pathway Enrichment:** Submits run target lists to Reactome's `AnalysisService` to highlight statistically enriched pathways (`found/total`, `pValue`, `FDR`) and tag matching nodes in the network.
* **PubMed Evidence Classification:** Separates direct disease-relevant publications from related-condition literature, adverse-event reports, and background noise.
* **Citation Post-Validation Guard:** Verifies every `ENSG`, `CHEMBL`, `PMID`, and `NCT` ID in Gemini's structured synthesis against the retrieved run payload and strips ungrounded IDs before rendering.
* **In-Memory Session Knowledge Graph:** Explorable `Disease → Target → Pathway → Drug → Publication → Trial → SafetyFlag` network with zero external graph database overhead.
* **Cancellable Runs & Reproducibility:** End-to-end **Stop Analysis** cancellation (`AbortController` + monotonic run IDs), instant `localStorage` run history, side-by-side Candidate Comparison (2–4 drugs), printable PDF reports, and versioned JSON exports (`drugnova.run.v2`).

---

## Architecture: Sequential 4-Stage Pipeline

1. **Stage 01 — Program Lead:** Normalizes the disease query, resolves disease ontology (`MONDO` / `EFO`), and initializes run provenance.
2. **Stage 02 — Biology:** Queries **Open Targets Platform GraphQL** for associated targets and 6-dimension target evidence profiles, enriched with **Reactome** pathway over-representation and on-demand **AlphaFold DB v6** structures.
3. **Stage 03 — Repurposing:** Queries **ChEMBL REST API** (`CC BY-SA 3.0`, zero API key) for approved drugs, clinical candidates, mechanisms of action, and regulatory safety flags (Black Box / withdrawn), paired with on-demand **2D structure** previews.
4. **Stage 04 — Evidence Critic:** Retrieves **PubMed E-utilities** abstracts and **ClinicalTrials.gov API v2** studies, computes deterministic 4-tier candidate prioritization, and runs schema-bound **Gemini synthesis** across four tabs (*Summary, Contradictions, Gaps, Next Steps*) with citation post-validation.

For complete architectural specifications, data contracts, and API schemas, see [`Design.md`](./Design.md).

---

## Six Dedicated Views

1. **Workspace:** Disease setup, hero launcher, and instant `localStorage` **History** switcher.
2. **Workflow:** Connected 4-stage execution stepper and 4-tabbed, citation-validated Gemini synthesis.
3. **Candidates:** Filterable 4-tier cards, 5-row Evidence Availability Checklist, `Trials: X` badges, 2D structure toggle, and a sticky **Side-by-Side Compare** matrix (2–4 drugs).
4. **Targets & Pathways:** 6-dimension target profiles, on-demand AlphaFold DB v6 cards, and Reactome enrichment badges.
5. **Network (Session KG):** Interactive typed graph with `Safety Flags` / `Pathways` toggles and a click-to-inspect drawer.
6. **Provenance:** Ontology resolution audit, API status logs for all seven sources, **Print / Save PDF**, and **`drugnova.run.v2` JSON export** (with copy fallback).

---

## Reference Runs (Disease-Agnostic)

* **Sickle Cell Anemia (`MONDO_0011382`)** — Rare genetic disease benchmark highlighting ontology resolution, tiering (*Existing Treatment* vs. *Repurposing Hypothesis*), live trials, and safety flags.
* **Breast Carcinoma (`MONDO_0004989`)** — Oncology benchmark demonstrating disease-agnostic scalability (101 nodes / 131 edges across `TP53`, `PIK3CA`, `ESR1`, and ChEMBL agents).

---

## Security & Resilience Safeguards

* **Strict Input Validation:** UniProt accessions and ChEMBL IDs (`/^CHEMBL\d+$/`) are validated server-side before outbound requests.
* **Allowlisted Outbound Hosts:** Structure and API proxies never fetch client-supplied URLs; all requests target fixed, verified HTTPS endpoints (e.g., `*.ebi.ac.uk`, `clinicaltrials.gov`, `reactome.org`) with `X-Content-Type-Options: nosniff` and response size caps.
* **Non-Blocking Isolation:** Enrichments run with strict timeouts and fail gracefully to `Unavailable` states without blocking core reports or exposing internal error details or secrets.
* **Cancellable Execution:** Active runs propagate `AbortSignal` across frontend and backend stages, stopping outbound work promptly and preventing stale responses from overwriting state.

---

## Local Setup

```bash
git clone [https://github.com/kedarharshita-lang/DrugNovaAIStudio.git](https://github.com/kedarharshita-lang/DrugNovaAIStudio.git)
cd DrugNovaAIStudio
npm install
