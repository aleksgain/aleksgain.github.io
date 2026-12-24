// Cloud Run builds a service's address from these, so nothing has to look it up.
import project from '../../infra/gcp/project.json' with { type: 'json' };

export const GCP_URL = `https://${project.service}-${project.projectNumber}.${project.region}.run.app`;
