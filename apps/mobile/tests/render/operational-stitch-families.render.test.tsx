import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ExportWorkflowScreen } from '../../src/native/screens/ExportWorkflowScreen';
import { LnprExportScreen } from '../../src/native/screens/LnprExportScreen';
import { RecordingsScreen } from '../../src/native/screens/RecordingsScreen';

const noop = jest.fn();

describe('Stitch operational screen families', () => {
  it('renders the F12 LNPR evidence export with truthful backend gating', () => {
    const result = render(
      <LnprExportScreen
        cameraLabel="CAM-04"
        eventId="LPR-88392-A"
        includeConfidenceScores
        includeRelatedSightings={false}
        includeSnapshots
        onBack={noop}
        onReasonChange={noop}
        onToggleConfidenceScores={noop}
        onToggleRedactMetadata={noop}
        onToggleRelatedSightings={noop}
        onToggleSnapshots={noop}
        plate="AB12 CDE"
        reason="Forensic review"
        redactMetadata={false}
        timestamp="2023-10-24"
        zoneLabel="Sector A / Gate 3"
      />,
    );

    expect(result.getByText('Export LNPR Evidence')).toBeTruthy();
    expect(result.getByText('Content Preview')).toBeTruthy();
    expect(result.getByLabelText('LNPR evidence preview unavailable')).toBeTruthy();
    expect(result.getByLabelText('Direct sharing unavailable')).toBeTruthy();
    expect(result.getByLabelText('Include Snapshots').props.accessibilityRole).toBe('switch');
    expect(result.getByLabelText('Export backend pending').props.accessibilityState.disabled).toBe(
      true,
    );
    expect(result.getByText('Awaiting connection to reporting service.')).toBeTruthy();
  });

  it.each([
    ['setup', 'Export Setup'],
    ['running', 'Export Progress'],
    ['downloaded', 'Export Complete'],
  ] as const)('renders the G07-G09 %s state', (status, title) => {
    const result = render(
      <ExportWorkflowScreen
        cameraLabel="CAM-SA-01"
        onBack={noop}
        onDownloadAgain={noop}
        onInitiate={noop}
        onRefresh={noop}
        onShare={noop}
        progressPercent={42}
        reason="Incident review"
        recordingId="JOB-9942-X"
        recordingTitle="Incident A4B9 South Gate"
        status={status}
      />,
    );
    expect(result.getByText(title)).toBeTruthy();
    if (status === 'running') expect(result.getByText(/notification will be sent/i)).toBeTruthy();
    if (status === 'downloaded') {
      expect(result.getByText('EXPORT_PACKAGE_READY')).toBeTruthy();
      expect(result.queryByText('View Evidence (Unavailable)')).toBeNull();
      expect(result.queryByText('Copy Link (Pending)')).toBeNull();
    }
  });

  it('renders G01 recording density and G13 states without hiding controls', () => {
    const result = render(
      <RecordingsScreen
        accessRestrictedMessage="Your current clearance level does not permit viewing classified archive footage."
        breadcrumb={['HQ', 'Buildings', 'Sector A']}
        connectionErrorMessage="Unable to reach the video archive server."
        emptyMessage="There are currently no recorded events in this sector matching your filters."
        expiredRecordingId="REC-992-EX"
        filters={['Last 24h', 'Motion Events']}
        onClearFilters={noop}
        onRetry={noop}
        recordings={[]}
        scopeLabel="HQ > Sector A"
        searchValue=""
        selectedFilter="Last 24h"
      />,
    );
    expect(result.getByText('No recordings found')).toBeTruthy();
    expect(result.getByText('Connection lost')).toBeTruthy();
    expect(result.getByText('Recording expired')).toBeTruthy();
    expect(result.getByText('Access restricted')).toBeTruthy();
    expect(result.queryByLabelText('Recording access request unavailable')).toBeNull();
    fireEvent.press(result.getByLabelText('Retry recording connection'));
  });
});
