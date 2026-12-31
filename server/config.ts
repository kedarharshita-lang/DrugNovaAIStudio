/**
 * Centralized server-side configuration for DrugNova.
 *
 * All external service base URLs, timeouts, pagination bounds, and
 * environment variable bindings live here so no secrets or URLs are
 * scattered across services.
 */

import dotenv from 'dotenv';

dotenv.config();

export interface DiseasePreset {
  name: string;
  primaryId: string;
  efoId?: string;
  mondoId?: string;
  description: string;
}

export const DEMO_DISEASE_PRESETS: DiseasePreset[] = [
  {
    name: 'Sickle Cell Anemia',
    primaryId: 'MONDO_0011382',
    efoId: 'EFO_0700066',
    mondoId: 'MONDO_0011382',
    description:
      'Inherited hemoglobinopathy caused by HBB beta-globin polymerization, chronic hemolysis, and vaso-occlusive crises.',
  },
  {
    name: 'Idiopathic Pulmonary Fibrosis',
    primaryId: 'EFO_0000768',
    efoId: 'EFO_0000768',
    mondoId: 'MONDO_0008345',
    description:
      'Chronic progressive fibrosing interstitial pneumonia associated with alveolar epithelial injury and aberrant repair.',
  },
  {
    name: 'Pulmonary Arterial Hypertension',
    primaryId: 'EFO_0001361',
    efoId: 'EFO_0001361',
    mondoId: 'MONDO_0015924',
    description:
      'Progressive pulmonary vascular remodeling leading to elevated pulmonary arterial pressure and right heart strain.',
  },
];

export const config = {
  server: {
    port: Number(process.env.PORT) || 3000,
    nodeEnv: process.env.NODE_ENV || 'development',
  },
  apis: {
    openTargetsGraphqlUrl: 'https://api.platform.opentargets.org/api/v4/graphql',
    openTargetsWebBaseUrl: 'https://platform.opentargets.org',
    chemblBaseUrl: 'https://www.ebi.ac.uk/chembl/api/data',
    chemblWebBaseUrl: 'https://www.ebi.ac.uk/chembl',
    pubmedBaseUrl: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
    pubmedWebBaseUrl: 'https://pubmed.ncbi.nlm.nih.gov',
    clinicalTrialsBaseUrl: 'https://clinicaltrials.gov/api/v2',
    clinicalTrialsWebBaseUrl: 'https://clinicaltrials.gov/study',
    alphafoldBaseUrl: 'https://alphafold.ebi.ac.uk/api/prediction',
    alphafoldWebBaseUrl: 'https://alphafold.ebi.ac.uk/entry',
    reactomeAnalysisUrl: 'https://reactome.org/AnalysisService/identifiers/projection',
    reactomeWebBaseUrl: 'https://reactome.org/content/detail',
    ncbiApiKey: process.env.NCBI_API_KEY?.trim() || '',
    pubmedToolName: 'DrugNovaResearchPlatform',
  },
    gemini: {
    apiKey: process.env.GEMINI_API_KEY?.trim() || '',

    // Google Cloud Vertex AI configuration
    projectId: process.env.GOOGLE_CLOUD_PROJECT?.trim() || '',
    location: process.env.GOOGLE_CLOUD_LOCATION?.trim() || 'global',

    model: process.env.GEMINI_MODEL?.trim() || 'gemini-helium',
    classifierModel:
      process.env.GEMINI_CLASSIFIER_MODEL?.trim() || 'gemini-3.5-flash-lite',
    timeoutMs: 45_000,
    },
  limits: {
    httpTimeoutMs: 14_000,
    enrichmentTimeoutMs: 9_000,
    httpMaxRetries: 2,
    defaultMaxTargets: 12,
    maxAllowedTargets: 20,
    defaultMaxCandidates: 8,
    maxAllowedCandidates: 15,
    pubmedMaxRefsPerCandidate: 4,
    clinicalTrialsPageSize: 5,
    reactomePageSize: 10,
    /** Respect NCBI E-utilities rate limit (3 req/s without key, 10 req/s with key) */
    pubmedRequestDelayMs: process.env.NCBI_API_KEY?.trim() ? 130 : 380,
  },
} as const;
