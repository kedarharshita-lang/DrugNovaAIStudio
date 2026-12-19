/**
 * Post-Validation Citation Guard for Gemini Evidence-Linked Synthesis (P1.3).
 *
 * Collects every retrieved identifier from the current analysis run
 * (ENSG..., CHEMBL..., PMID:..., MONDO:.../MONDO_..., EFO:.../EFO_...),
 * verifies every citation emitted by Gemini across all four structured sections
 * (summaryClaims, contradictoryEvidence, missingEvidence, researchRecommendations),
 * and strips or flags any ungrounded citation ID before rendering.
 */

import type {
  BiologicalTarget,
  DiseaseProfile,
  EvidenceLinkedSynthesis,
  RepurposingCandidate,
} from '../../shared/types.ts';

export interface RawEvidenceLinkedSynthesis {
  summaryClaims?: Array<{ claim: string; citations?: string[] }>;
  contradictoryEvidence?: Array<{
    topic: string;
    conflict: string;
    citations?: string[];
  }>;
  missingEvidence?: Array<{ gap: string; citations?: string[] }>;
  researchRecommendations?: Array<{
    action: string;
    rationale: string;
    citations?: string[];
  }>;
}

const INLINE_ID_REGEX =
  /\b(ENSG\d{6,}|CHEMBL\d+|PMID\s*:\s*\d+|NCT\d{8}|(?:MONDO|EFO|ORPHANET|HP|DOID)[:_]\d+)\b/gi;

/**
 * Normalizes known biomedical identifiers into canonical lookup keys so
 * `MONDO_0011382` and `MONDO:0011382`, or `PMID: 12345` and `PMID:12345`,
 * compare consistently.
 */
function normalizeCitationKey(raw: string): string {
  const trimmed = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (/^PMID:\d+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^\d{5,}$/.test(trimmed)) {
    return `PMID:${trimmed}`;
  }
  if (/^(MONDO|EFO|ORPHANET|HP|DOID)[_:]\d+$/.test(trimmed)) {
    return trimmed.replace('_', ':');
  }
  return trimmed;
}

/**
 * Builds a Map of normalized citation key -> canonical display ID from all
 * strictly retrieved records in the current DrugNova run.
 */
export function buildRetrievedCitationAllowlist(params: {
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  candidates: RepurposingCandidate[];
}): Map<string, string> {
  const allowlist = new Map<string, string>();

  const registerOntology = (id?: string | null) => {
    if (!id) return;
    const clean = id.trim();
    if (!clean) return;
    const key = normalizeCitationKey(clean);
    const canonical = /^(MONDO|EFO|ORPHANET|HP|DOID)[_:]/i.test(clean)
      ? clean.toUpperCase().replace('_', ':')
      : clean;
    allowlist.set(key, canonical);
  };

  registerOntology(params.disease.primaryId);
  registerOntology(params.disease.efoId);
  registerOntology(params.disease.mondoId);
  for (const ref of params.disease.ontologyResolution.crossRefs) {
    registerOntology(ref.id);
  }
  for (const xref of params.disease.dbXRefs) {
    if (/^(MONDO|EFO|ORPHANET|HP|DOID)[:_]\d+$/i.test(xref.trim())) {
      registerOntology(xref);
    }
  }

  for (const target of params.targets) {
    if (target.ensemblId) {
      const id = target.ensemblId.trim().toUpperCase();
      allowlist.set(normalizeCitationKey(id), id);
    }
  }

  for (const candidate of params.candidates) {
    if (candidate.moleculeChemblId) {
      const id = candidate.moleculeChemblId.trim().toUpperCase();
      allowlist.set(normalizeCitationKey(id), id);
    }
    for (const edge of candidate.edges) {
      if (edge.targetEnsg) {
        const ensg = edge.targetEnsg.trim().toUpperCase();
        allowlist.set(normalizeCitationKey(ensg), ensg);
      }
      if (edge.targetChemblId) {
        const tChembl = edge.targetChemblId.trim().toUpperCase();
        allowlist.set(normalizeCitationKey(tChembl), tChembl);
      }
    }
    for (const rec of candidate.literature.classifiedRecords) {
      if (rec.pmid) {
        const canonical = `PMID:${rec.pmid.trim()}`;
        allowlist.set(normalizeCitationKey(canonical), canonical);
      }
    }
    for (const study of candidate.clinicalTrials?.studies ?? []) {
      const nctId = study.nctId?.trim().toUpperCase();
      if (nctId && /^NCT\d{8}$/.test(nctId)) {
        allowlist.set(normalizeCitationKey(nctId), nctId);
      }
    }
  }

  return allowlist;
}

/**
 * Validates all structured citations and inline biomedical IDs in Gemini's
 * synthesis output against the retrieved run payload, stripping ungrounded IDs
 * and recording an audit summary.
 */
export function validateAndSanitizeSynthesis(params: {
  raw: RawEvidenceLinkedSynthesis;
  disease: DiseaseProfile;
  targets: BiologicalTarget[];
  candidates: RepurposingCandidate[];
}): EvidenceLinkedSynthesis {
  const allowlist = buildRetrievedCitationAllowlist({
    disease: params.disease,
    targets: params.targets,
    candidates: params.candidates,
  });

  let totalCitationsChecked = 0;
  let verifiedCitationCount = 0;
  const strippedSet = new Set<string>();
  let itemsFlaggedCount = 0;

  const sanitizeCitationsArray = (
    citations?: string[]
  ): { verified: string[]; hadStripped: boolean } => {
    const verified: string[] = [];
    const seen = new Set<string>();
    let hadStripped = false;

    for (const rawCite of citations ?? []) {
      const trimmed = String(rawCite || '').trim();
      if (!trimmed) continue;
      totalCitationsChecked += 1;

      const key = normalizeCitationKey(trimmed);
      const canonical = allowlist.get(key);
      if (canonical) {
        verifiedCitationCount += 1;
        if (!seen.has(canonical)) {
          seen.add(canonical);
          verified.push(canonical);
        }
      } else {
        hadStripped = true;
        strippedSet.add(trimmed);
      }
    }

    return { verified, hadStripped };
  };

  const sanitizeInlineText = (
    text: string
  ): { cleanText: string; hadStripped: boolean } => {
    let hadStripped = false;
    const cleanText = (text || '').replace(INLINE_ID_REGEX, (match) => {
      totalCitationsChecked += 1;
      const key = normalizeCitationKey(match);
      const canonical = allowlist.get(key);
      if (canonical) {
        verifiedCitationCount += 1;
        return match;
      }
      hadStripped = true;
      strippedSet.add(match.trim());
      return '[ungrounded ID stripped]';
    });
    return { cleanText: cleanText.trim(), hadStripped };
  };

  const summaryClaims = (params.raw.summaryClaims ?? [])
    .filter((item) => Boolean(item?.claim?.trim()))
    .map((item) => {
      const t = sanitizeInlineText(item.claim);
      const c = sanitizeCitationsArray(item.citations);
      if (t.hadStripped || c.hadStripped) itemsFlaggedCount += 1;
      return {
        claim: t.cleanText,
        citations: c.verified,
      };
    });

  const contradictoryEvidence = (params.raw.contradictoryEvidence ?? [])
    .filter((item) => Boolean(item?.topic?.trim() && item?.conflict?.trim()))
    .map((item) => {
      const topic = sanitizeInlineText(item.topic);
      const conflict = sanitizeInlineText(item.conflict);
      const c = sanitizeCitationsArray(item.citations);
      if (topic.hadStripped || conflict.hadStripped || c.hadStripped) {
        itemsFlaggedCount += 1;
      }
      return {
        topic: topic.cleanText,
        conflict: conflict.cleanText,
        citations: c.verified,
      };
    });

  const missingEvidence = (params.raw.missingEvidence ?? [])
    .filter((item) => Boolean(item?.gap?.trim()))
    .map((item) => {
      const gap = sanitizeInlineText(item.gap);
      const c = sanitizeCitationsArray(item.citations);
      if (gap.hadStripped || c.hadStripped) itemsFlaggedCount += 1;
      return {
        gap: gap.cleanText,
        citations: c.verified,
      };
    });

  const researchRecommendations = (params.raw.researchRecommendations ?? [])
    .filter((item) => Boolean(item?.action?.trim() && item?.rationale?.trim()))
    .map((item) => {
      const action = sanitizeInlineText(item.action);
      const rationale = sanitizeInlineText(item.rationale);
      const c = sanitizeCitationsArray(item.citations);
      if (action.hadStripped || rationale.hadStripped || c.hadStripped) {
        itemsFlaggedCount += 1;
      }
      return {
        action: action.cleanText,
        rationale: rationale.cleanText,
        citations: c.verified,
      };
    });

  return {
    summaryClaims,
    contradictoryEvidence,
    missingEvidence,
    researchRecommendations,
    validation: {
      totalCitationsChecked,
      verifiedCitationCount,
      strippedUngroundedCitations: Array.from(strippedSet),
      itemsFlaggedCount,
    },
  };
}
