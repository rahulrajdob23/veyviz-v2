#!/usr/bin/env node
import path from 'node:path';
import {
  asvsLevel,
  asvsVersion,
  docsRoot,
  matrixJsonPath,
  readJson,
  writeJson,
  writeText,
} from './lib.mjs';

function parseArgs(argv) {
  const parsed = {
    productName: 'Veyviz Enterprise',
    productVersion: 'current repository build',
    issuer: 'AcumenBridge Security Engineering',
  };

  for (const arg of argv) {
    if (arg.startsWith('--product-name=')) {
      parsed.productName = arg.slice('--product-name='.length).trim() || parsed.productName;
    } else if (arg.startsWith('--product-version=')) {
      parsed.productVersion =
        arg.slice('--product-version='.length).trim() || parsed.productVersion;
    } else if (arg.startsWith('--issuer=')) {
      parsed.issuer = arg.slice('--issuer='.length).trim() || parsed.issuer;
    }
  }

  return parsed;
}

function relativeDoc(filePath) {
  return path.relative(process.cwd(), filePath).replace(/\\/g, '/');
}

function statusLabel(summary) {
  return summary.fail === 0 ? 'ATTESTABLE' : 'NOT ATTESTABLE';
}

function recommendedClaim(summary) {
  if (summary.fail === 0) {
    return `Assessed against OWASP ASVS v${asvsVersion} Level ${asvsLevel}; all applicable controls are closed (PASS or N/A) in the repository evidence pack.`;
  }

  return `Assessment against OWASP ASVS v${asvsVersion} Level ${asvsLevel} is in progress; the current evidence pack does not support a compliance attestation because ${summary.fail} controls remain FAIL.`;
}

function buildMarkdown({ productName, productVersion, issuer, matrix, failedControls }) {
  const status = statusLabel(matrix.summary);
  const lines = [
    `# ${productName} ASVS Client Attestation Pack`,
    '',
    `- Product: ${productName}`,
    `- Product Version: ${productVersion}`,
    `- Standard: OWASP ASVS v${asvsVersion} Level ${asvsLevel}`,
    `- Assessment Status: ${status}`,
    `- Matrix Generated At (UTC): ${matrix.generated_at_utc}`,
    `- Issued By: ${issuer}`,
    '',
    '## Important Notice',
    '',
    'This document is not an official OWASP certificate. OWASP does not certify software products against ASVS. This pack is an internal or third-party assessment artifact that should be used as evidence, not as an OWASP endorsement.',
    '',
    '## Assessment Summary',
    '',
    `- Total Controls: ${matrix.summary.total}`,
    `- PASS: ${matrix.summary.pass}`,
    `- FAIL: ${matrix.summary.fail}`,
    `- N/A: ${matrix.summary.na}`,
    `- Automated Controls: ${matrix.summary.automated}`,
    `- Manual-Only Controls: ${matrix.summary.manualOnly}`,
    '',
    '## Recommended Client-Safe Claim',
    '',
    recommendedClaim(matrix.summary),
    '',
    '## What N/A Means',
    '',
    'N/A means "Not Applicable." These controls are closed with documented justification because the product does not implement the feature or technology addressed by that control. They are not treated as failures.',
    '',
    '## Evidence Package',
    '',
    `- Matrix: \`${relativeDoc(matrixJsonPath)}\``,
    `- Manual evidence source: \`${relativeDoc(path.join(docsRoot, 'manual-overrides.v5.json'))}\``,
    `- Legacy override sync: \`${relativeDoc(path.join(docsRoot, 'manual-overrides.json'))}\``,
  ];

  if (matrix.evidence_artifact) {
    lines.push(`- Automated evidence bundle: \`${matrix.evidence_artifact}\``);
  }

  lines.push('', '## Current Blocking Controls');

  if (failedControls.length === 0) {
    lines.push('', 'None. The current matrix shows zero FAIL controls.');
  } else {
    lines.push('', '| Control | Chapter | Description |', '| --- | --- | --- |');
    for (const control of failedControls) {
      lines.push(
        `| ${control.id_full} | ${control.chapter_id} | ${control.description.replace(/\|/g, '\\|')} |`,
      );
    }
  }

  lines.push('', '## Client Guidance', '');

  if (failedControls.length === 0) {
    lines.push(
      `Share this pack together with \`${relativeDoc(matrixJsonPath)}\` and the linked evidence artifacts. If a customer requires independent assurance, commission an external assessor to issue a signed attestation letter based on this evidence pack.`,
    );
  } else {
    lines.push(
      'Do not present the product as ASVS compliant to a client in the current state. Share this pack only as a status report or remediation-progress artifact until the FAIL count returns to zero.',
    );
  }

  return `${lines.join('\n')}\n`;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const matrix = readJson(matrixJsonPath);
  const failedControls = (matrix.requirements ?? []).filter((row) => row.status === 'FAIL');
  const status = statusLabel(matrix.summary);
  const artifactBase = path.join(docsRoot, 'client-attestation');

  const summary = {
    product_name: options.productName,
    product_version: options.productVersion,
    standard: `OWASP ASVS v${asvsVersion} Level ${asvsLevel}`,
    issued_by: options.issuer,
    generated_at_utc: new Date().toISOString(),
    assessment_status: status,
    matrix_generated_at_utc: matrix.generated_at_utc,
    summary: matrix.summary,
    evidence_artifact: matrix.evidence_artifact ?? null,
    recommended_client_claim: recommendedClaim(matrix.summary),
    official_owasp_certificate_available: false,
    failed_controls: failedControls.map((control) => ({
      id_full: control.id_full,
      chapter_id: control.chapter_id,
      description: control.description,
    })),
    artifact_paths: {
      markdown: relativeDoc(`${artifactBase}.md`),
      json: relativeDoc(`${artifactBase}.json`),
      matrix: relativeDoc(matrixJsonPath),
      manual_overrides_v5: relativeDoc(path.join(docsRoot, 'manual-overrides.v5.json')),
      manual_overrides_legacy: relativeDoc(path.join(docsRoot, 'manual-overrides.json')),
      automated_evidence: matrix.evidence_artifact ?? null,
    },
  };

  writeJson(`${artifactBase}.json`, summary);
  writeText(
    `${artifactBase}.md`,
    buildMarkdown({
      productName: options.productName,
      productVersion: options.productVersion,
      issuer: options.issuer,
      matrix,
      failedControls,
    }),
  );

  console.log(
    `client attestation generated (status=${status}, pass=${matrix.summary.pass}, fail=${matrix.summary.fail}, n/a=${matrix.summary.na})`,
  );
}

main();
