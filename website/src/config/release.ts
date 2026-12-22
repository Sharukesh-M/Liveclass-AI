export interface ReleaseConfig {
  productName: string;
  version: string;
  isPublished: boolean;
  comingSoonMessage: string;
  installerFilename: string;
  fileSize: string;
  releaseDate: string;
  architecture: string;
  sha256: string;
  downloadUrl: string;
  releasePageUrl: string;
  releaseNotes: string[];
}

/**
 * Centralized release metadata for LIVECLASS AI.
 * Update ONLY this file when publishing a new GitHub Release.
 * Never set a placeholder/fake downloadUrl; keep isPublished: false until the
 * real Windows .exe asset is uploaded and verified on GitHub Releases.
 */
export const LATEST_RELEASE: ReleaseConfig = {
  productName: 'LIVECLASS AI',
  version: 'v1.0.0',
  isPublished: false,
  comingSoonMessage: 'Windows installer coming soon.',
  installerFilename: 'LIVECLASS-AI-Setup-1.0.0.exe',
  fileSize: 'Pending Windows release build',
  releaseDate: 'Pending publication',
  architecture: 'Windows 10 / 11 (64-bit x64)',
  sha256: '',
  downloadUrl: '',
  releasePageUrl: 'https://github.com/Sharukesh-M/Liveclass-AI/releases',
  releaseNotes: [
    'Teacher voice verification (ECAPA-TDNN + Silero VAD) to filter background/student voices.',
    'Confidence-aware Faster-Whisper transcription with syllabus-grounded technical term suggestions.',
    'Syllabus-Anchored Progressive Concept Graph (SA-PCG) & Hybrid RAG textbook citations.',
    'Adaptive chalkboard visualization engine with dual-screen Electron projector synchronization.',
    'One-click academic lecture PDF & institutional report export via ReportLab.',
  ],
};
