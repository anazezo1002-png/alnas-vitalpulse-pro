/** Centralized white-label clinical branding configuration (defaults to Al Nas Hospital). */

export interface ClinicalBranding {
  hospitalName: string;
  appName: string;
  fullTitle: string;
  subtitle: string;
  hotline: string;
  bedPrefix: string;
  exportFilenamePrefix: string;
}

export const BRANDING: ClinicalBranding = {
  hospitalName: 'Al Nas Hospital',
  appName: 'VitalPulse Pro',
  fullTitle: 'Al Nas VitalPulse Pro',
  subtitle: 'Cardiac ICU & PICU Simulator',
  hotline: '16441',
  bedPrefix: 'Al Nas',
  exportFilenamePrefix: 'alnas-vitalpulse',
};
