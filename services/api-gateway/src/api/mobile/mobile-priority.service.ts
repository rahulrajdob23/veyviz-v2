import { Injectable } from '@nestjs/common';

export type MobilePriorityInput = {
  kind?: string;
  severity?: string;
  status?: string;
  createdAt?: string | number | Date;
  updatedAt?: string | number | Date;
  authorityStatus?: string;
  policyStatus?: string;
  cameraHealth?: string;
  cameraStatus?: string;
  occupancyThresholdBreached?: boolean;
  operationsAnomaly?: boolean;
  criticality?: string | number;
  assignedScope?: boolean;
  pinned?: boolean;
  recentlyViewed?: boolean;
};

export type MobilePriorityResult = {
  score: number;
  band: 'critical' | 'high' | 'medium' | 'normal';
  reasons: string[];
};

@Injectable()
export class MobilePriorityService {
  score(input: MobilePriorityInput, now = Date.now()): MobilePriorityResult {
    const reasons: string[] = [];
    let score = 0;

    const severity = normalized(input.severity);
    if (severity === 'critical') {
      score += 100;
      reasons.push('critical_alert');
    } else if (severity === 'high') {
      score += 70;
      reasons.push('high_alert');
    } else if (severity === 'medium') {
      score += 40;
      reasons.push('medium_alert');
    }

    const status = normalized(input.status);
    if (['resolved', 'closed', 'ack', 'acknowledged'].includes(status)) {
      score -= 40;
      reasons.push('resolved_or_acknowledged');
    }

    const authorityStatus = normalized(input.authorityStatus || input.policyStatus);
    if (['watchlist', 'restricted', 'deny', 'blocked', 'critical_hit'].includes(authorityStatus)) {
      score += 100;
      reasons.push('lnpr_watchlist_or_restricted');
    }

    const cameraHealth = normalized(input.cameraHealth || input.cameraStatus);
    if (['offline', 'critical'].includes(cameraHealth)) {
      score += 60;
      reasons.push('camera_offline_or_critical');
    } else if (['degraded', 'warning'].includes(cameraHealth)) {
      score += 35;
      reasons.push('camera_degraded');
    }

    if (input.occupancyThresholdBreached) {
      score += 50;
      reasons.push('occupancy_threshold_breach');
    }
    if (input.operationsAnomaly) {
      score += 45;
      reasons.push('operations_anomaly');
    }
    if (isHighCriticality(input.criticality)) {
      score += 20;
      reasons.push('high_criticality');
    }
    if (input.assignedScope) {
      score += 20;
      reasons.push('assigned_scope');
    }
    if (input.pinned) {
      score += 15;
      reasons.push('pinned');
    }
    if (input.recentlyViewed) {
      score += 10;
      reasons.push('recently_viewed');
    }

    const eventTime = eventTimestamp(input.createdAt ?? input.updatedAt);
    if (eventTime && now - eventTime <= 5 * 60 * 1000) {
      score += 30;
      reasons.push('recent_activity');
    } else if (eventTime && now - eventTime > 24 * 60 * 60 * 1000) {
      score -= 20;
      reasons.push('stale_activity');
    }

    return {
      score,
      band: priorityBand(score),
      reasons,
    };
  }
}

function normalized(value?: string) {
  return value?.trim().toLowerCase() ?? '';
}

function isHighCriticality(value: unknown) {
  if (typeof value === 'number') {
    return value >= 70;
  }
  return ['high', 'critical', 'restricted', 'priority'].includes(normalized(String(value ?? '')));
}

function eventTimestamp(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function priorityBand(score: number): MobilePriorityResult['band'] {
  if (score >= 100) return 'critical';
  if (score >= 70) return 'high';
  if (score >= 40) return 'medium';
  return 'normal';
}
