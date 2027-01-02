import type { Challenge, ChallengeSummary } from '../../types/domain';
import type { ChallengeProvider } from '../contracts';
import { type ApiClient, HcrApiError } from './apiClient';
import { openStage } from '../openStage';
import { challengeFromDto, type ChallengeDefinitionDto } from './challengeDto';

/**
 * Serves challenges from the HCR backend.
 *
 * Implements the same `ChallengeProvider` interface as the local one, so the
 * workbench, engine and scoring are untouched — this is the seam SPEC v0.3 §15
 * reserved, used exactly as intended.
 */
export class HttpChallengeProvider implements ChallengeProvider {
  constructor(private readonly client: ApiClient) {}

  async getOpenStage(): Promise<Challenge> {
    // An arm's Wi-Fi hotspot can look online while having no Internet route.
    if (globalThis.window?.hcrApp?.available || globalThis.navigator?.onLine === false) {
      return openStage();
    }
    try {
      return openStage(await this.client.get('/api/v1/open-stage'));
    } catch (error) {
      if (error instanceof HcrApiError && (error.options.status === 404 || error.retryable)) {
        return openStage();
      }
      throw error;
    }
  }

  async listChallenges(): Promise<ChallengeSummary[]> {
    return this.client.get<ChallengeSummary[]>('/api/v1/challenges');
  }

  async getChallenge(id: string, version?: number): Promise<Challenge> {
    const suffix = version === undefined ? '' : `/${encodeURIComponent(version)}`;
    const dto = await this.client.get<ChallengeDefinitionDto>(
      `/api/v1/challenges/${encodeURIComponent(id)}${suffix}`,
    );
    return challengeFromDto(dto);
  }
}
