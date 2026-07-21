import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../../../../');

function log(msg) {
  console.log(`[VALIDATOR] ${msg}`);
}

function logError(msg) {
  console.error(`[VALIDATOR ERROR] ${msg}`);
}

// 1. STATE MACHINE CSV PARSER
function parseCSV(content) {
  const lines = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    const nextChar = content[i + 1];
    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        cell += '"';
        i++; // skip escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      row.push(cell.trim());
      cell = '';
    } else if ((char === '\r' || char === '\n') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++;
      }
      row.push(cell.trim());
      if (row.length > 1 || (row.length === 1 && row[0] !== '')) {
        lines.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell || row.length > 0) {
    row.push(cell.trim());
    lines.push(row);
  }
  return lines;
}

function csvToObjects(headers, rows) {
  return rows.map((row) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = row[idx] || '';
    });
    return obj;
  });
}

async function run() {
  let hasFailed = false;

  // BASELINE SHA DEFINED BY REQUIREMENT
  const baselineSha = 'e8d152329d7756109d7828fd859deee4d6333f7a';

  log('Starting Checkback 1 Validation checks...');

  // 2. CHECK 1: NO PRODUCT SOURCE CODE MODIFIED IN BRANCH VS BASELINE
  log(`Verifying no product source files changed vs baseline ${baselineSha}...`);
  try {
    const diffOutput = execSync(`git diff --name-only ${baselineSha}`, {
      cwd: projectRoot,
      encoding: 'utf-8',
    });
    const changedFiles = diffOutput
      .split('\n')
      .map((f) => f.trim())
      .filter(Boolean);

    const productFilesChanged = changedFiles.filter((file) => {
      const isDocs = file.startsWith('docs/');
      const isDecisions = file === 'context/DECISIONS.md';
      const isCurrentTask = file === 'context/CURRENT_TASK.md';
      return !isDocs && !isDecisions && !isCurrentTask;
    });

    if (productFilesChanged.length > 0) {
      logError(
        `Violations found! Product source files were modified on this branch: \n${productFilesChanged.join('\n')}`,
      );
      hasFailed = true;
    } else {
      log('Success: No product source files changed.');
    }
  } catch (err) {
    logError(`Failed to run git diff command. Check baseline SHA: ${err.message}`);
    hasFailed = true;
  }

  // 3. READ LEDGER FILES
  const salvageManifestPath = path.join(
    projectRoot,
    'docs/mobile-v1/takeover/checkback1_salvage_manifest.csv',
  );
  const componentLedgerPath = path.join(
    projectRoot,
    'docs/mobile-v1/takeover/checkback1_component_contract_ledger.csv',
  );
  const findingsCoveragePath = path.join(
    projectRoot,
    'docs/mobile-v1/takeover/checkback1_findings_coverage.csv',
  );
  const gateLedgerPath = path.join(
    projectRoot,
    'docs/mobile-v1/takeover/checkback1_gate_ledger.csv',
  );
  const webAllowlistPath = path.join(
    projectRoot,
    'docs/mobile-v1/takeover/checkback1_web_allowlist_map.csv',
  );
  const ownerWiringMapPath = path.join(
    projectRoot,
    'docs/mobile-v1/takeover/checkback1_owner_wiring_map.csv',
  );

  // Verify paths exist
  const requiredPaths = [
    salvageManifestPath,
    componentLedgerPath,
    findingsCoveragePath,
    gateLedgerPath,
    webAllowlistPath,
    ownerWiringMapPath,
  ];
  for (const p of requiredPaths) {
    if (!fs.existsSync(p)) {
      logError(`Required file missing: ${p}`);
      hasFailed = true;
    }
  }

  if (hasFailed) {
    process.exit(1);
  }

  // Parse files
  const salvageData = parseCSV(fs.readFileSync(salvageManifestPath, 'utf8'));
  const salvageHeaders = salvageData[0];
  const salvageRows = csvToObjects(salvageHeaders, salvageData.slice(1));

  const componentData = parseCSV(fs.readFileSync(componentLedgerPath, 'utf8'));
  const componentHeaders = componentData[0];
  const componentRows = csvToObjects(componentHeaders, componentData.slice(1));

  const findingsData = parseCSV(fs.readFileSync(findingsCoveragePath, 'utf8'));
  const findingsHeaders = findingsData[0];
  const findingsRows = csvToObjects(findingsHeaders, findingsData.slice(1));

  const gateData = parseCSV(fs.readFileSync(gateLedgerPath, 'utf8'));
  const gateHeaders = gateData[0];
  const gateRows = csvToObjects(gateHeaders, gateData.slice(1));

  const webAllowlistData = parseCSV(fs.readFileSync(webAllowlistPath, 'utf8'));
  const webAllowlistHeaders = webAllowlistData[0];
  const webAllowlistRows = csvToObjects(webAllowlistHeaders, webAllowlistData.slice(1));

  const ownerWiringData = parseCSV(fs.readFileSync(ownerWiringMapPath, 'utf8'));
  const ownerWiringHeaders = ownerWiringData[0];
  const ownerWiringRows = csvToObjects(ownerWiringHeaders, ownerWiringData.slice(1));

  // 4. CHECK 2: VALIDATE SALVAGE MANIFEST DECISIONS
  log('Validating salvage manifest...');
  let manifestErrors = 0;

  // Specifically check live lifecycle coordinator decision is REWRITE
  const liveLifecycleFiles = salvageRows.filter(
    (row) => row['current path'] && row['current path'].includes('nativeLiveLifecycleCoordinator'),
  );
  if (liveLifecycleFiles.length === 0) {
    logError('Could not find nativeLiveLifecycleCoordinator rows in salvage manifest.');
    manifestErrors++;
  } else {
    for (const row of liveLifecycleFiles) {
      if (row['salvage decision'] !== 'REWRITE') {
        logError(
          `Incorrect decision for ${row['current path']}: expected REWRITE, got ${row['salvage decision']}`,
        );
        manifestErrors++;
      }
    }
  }

  // Check no "unknown" or empty fields exist in manifest
  salvageRows.forEach((row, index) => {
    const filePath = row['current path'] || row['old path (when renamed)'];
    const fieldsToCheck = [
      'business owner',
      'technical dependencies',
      'customer journey affected',
      'salvage decision',
      'decision reason',
      'exclusive Track owner',
    ];
    fieldsToCheck.forEach((field) => {
      const val = (row[field] || '').trim();
      if (!val || val.toLowerCase() === 'unknown') {
        logError(`Row ${index + 2} (${filePath}): Empty or 'unknown' value for field '${field}'`);
        manifestErrors++;
      }
    });
  });

  if (manifestErrors > 0) {
    logError(`Salvage manifest validation failed with ${manifestErrors} errors.`);
    hasFailed = true;
  } else {
    log('Success: Salvage manifest is fully populated and correct.');
  }

  // 5. CHECK 3: VALIDATE COMPONENT CONTRACT LEDGER
  log('Validating component contract ledger...');
  let componentErrors = 0;
  const componentIds = new Set();

  componentRows.forEach((row, index) => {
    const accId = row['acceptance ID'];

    // Check ID unique
    if (componentIds.has(accId)) {
      logError(`Row ${index + 2}: Duplicate acceptance ID '${accId}'`);
      componentErrors++;
    }
    componentIds.add(accId);

    // Check ID non-filler
    if (
      accId.includes('CUSTOM-WIDGET') ||
      accId.includes('filler') ||
      /DASHBOARD-CUSTOM-WIDGET-\d+/.test(accId)
    ) {
      logError(`Row ${index + 2}: Filler or placeholder acceptance ID found: '${accId}'`);
      componentErrors++;
    }

    // Check route structure and split columns
    const currRoute = row['current route'];
    const currHandler = row['current handler'];
    const currPerm = row['current permission'];
    const currState = row['current state'];
    const targetRoute = row['target route'];
    const targetHandler = row['target handler'];
    const targetPerm = row['target permission'];
    const targetState = row['target state'];

    if (
      !currRoute ||
      !currHandler ||
      !currPerm ||
      !currState ||
      !targetRoute ||
      !targetHandler ||
      !targetPerm ||
      !targetState
    ) {
      logError(
        `Row ${index + 2} (${accId}): Split current/target routing columns are not fully populated.`,
      );
      componentErrors++;
    }

    // Check namespaces and permission correctness
    if (currRoute.includes('/lnpr/')) {
      logError(
        `Row ${index + 2} (${accId}): Route uses incorrect namespace '/lnpr/' instead of '/lpr/'.`,
      );
      componentErrors++;
    }

    // Check valid permission names
    const allowedPermissions = [
      'camera.streams.read',
      'alerts.alerts.read',
      'alerts.alerts.write',
      'recording.files.read',
      'recording.signed_urls.export',
      'topology.sites.read',
      'dashboard.snapshots.read',
      'analytics.kpis.read',
      'analytics.lnpr.read',
      'lpr.visits.annotate',
      'camera.registry.read',
      'none',
    ];
    if (currPerm && !allowedPermissions.includes(currPerm)) {
      logError(`Row ${index + 2} (${accId}): Invalid current permission name '${currPerm}'`);
      componentErrors++;
    }
    if (targetPerm && !allowedPermissions.includes(targetPerm)) {
      logError(`Row ${index + 2} (${accId}): Invalid target permission name '${targetPerm}'`);
      componentErrors++;
    }
  });

  if (componentErrors > 0) {
    logError(`Component contract ledger validation failed with ${componentErrors} errors.`);
    hasFailed = true;
  } else {
    log(
      'Success: Component contract ledger has zero filler IDs and correct route/permission paths.',
    );
  }

  // 6. CHECK 4: VALIDATE FINDINGS COVERAGE REFERENTIAL INTEGRITY
  log('Validating findings coverage referential integrity...');
  let findingsErrors = 0;

  // Valid gate IDs
  const validGateIds = new Set(gateRows.map((row) => row['gate ID']).filter(Boolean));
  if (validGateIds.size === 0) {
    logError('Gate ledger contains zero gate IDs.');
    findingsErrors++;
  }

  findingsRows.forEach((row, index) => {
    const findingId = row['finding/page'];
    const coverageStr = row['acceptance IDs covering it'];
    const coverages = coverageStr
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);

    if (coverages.length === 0) {
      logError(`Row ${index + 2} (${findingId}): Missing coverages.`);
      findingsErrors++;
    }

    coverages.forEach((covId) => {
      if (covId === 'none') {
        return; // Skip 'none' validation
      }
      const existsInComponents = componentIds.has(covId);
      const existsInGates = validGateIds.has(covId);
      if (!existsInComponents && !existsInGates) {
        logError(
          `Row ${index + 2} (${findingId}): Referenced coverage ID '${covId}' does not exist in component or gate ledgers.`,
        );
        findingsErrors++;
      }
    });
  });

  if (findingsErrors > 0) {
    logError(`Findings coverage validation failed with ${findingsErrors} errors.`);
    hasFailed = true;
  } else {
    log('Success: Findings coverage references are fully resolved in ledgers.');
  }

  // 7. CHECK 5: VALIDATE WEB ALLOWLIST MAP (Factual existence check)
  log('Validating Web allowlist map paths exist on disk...');
  let allowlistErrors = 0;
  webAllowlistRows.forEach((row, index) => {
    const id = row['allowlist ID'];
    const ui = row['UI component file'];
    const helper = row['helper file'];
    const service = row['shared service file'];
    const test = row['test file'];

    if (!id || !ui || !helper || !service || !test) {
      logError(`Row ${index + 2}: Web allowlist row missing required mapping files.`);
      allowlistErrors++;
      return;
    }

    // Check files exist on disk
    const pathsToCheck = [ui, helper, service, test];
    pathsToCheck.forEach((file) => {
      const fullPath = path.join(projectRoot, file);
      if (!fs.existsSync(fullPath)) {
        logError(`Web allowlist ID ${id}: File does not exist on disk: '${file}'`);
        allowlistErrors++;
      }
    });
  });

  if (allowlistErrors > 0) {
    logError(`Web allowlist map validation failed with ${allowlistErrors} errors.`);
    hasFailed = true;
  } else {
    log('Success: Web allowlist map is correct and all files exist on disk.');
  }

  // 8. CHECK 6: VALIDATE OWNER WIRING MAP (Factual source-code validation)
  log('Validating owner wiring map against controller source code...');
  let wiringErrors = 0;
  if (ownerWiringRows.length !== 47) {
    logError(
      `Owner wiring map expected 47 registered API routes, found ${ownerWiringRows.length}.`,
    );
    wiringErrors++;
  }

  // Load controller routes
  const controllerMapping = {
    MobileAuthController: 'services/api-gateway/src/api/mobile/mobile-auth.controller.ts',
    MobileLiveController: 'services/api-gateway/src/api/mobile/mobile-live.controller.ts',
    MobileMediaController: 'services/api-gateway/src/api/mobile/mobile-media.controller.ts',
    MobileReadController: 'services/api-gateway/src/api/mobile/mobile-read.controller.ts',
  };

  const extractedRoutes = {}; // Maps method -> Set of HTTP Path patterns

  Object.entries(controllerMapping).forEach(([className, relPath]) => {
    const fullPath = path.join(projectRoot, relPath);
    if (!fs.existsSync(fullPath)) {
      logError(`Controller source file not found: ${relPath}`);
      wiringErrors++;
      return;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    const controllerMatch = /@Controller\(['"]([^'"]+)['"]\)/.exec(content);
    if (!controllerMatch) {
      logError(`Could not find @Controller decorator in ${className}`);
      wiringErrors++;
      return;
    }
    const prefix = controllerMatch[1];

    // Parse decorators and scan next method signature
    const decoratorRegex = /@(Get|Post|Patch|Delete|All|Head)\((?:['"]([^'"]*)['"])?\)/g;
    let match;
    while ((match = decoratorRegex.exec(content)) !== null) {
      const decorator = match[1];
      const routePath = match[2] || '';
      const index = match.index;
      const rest = content.slice(index);

      const methodMatch = /(?:^|[^@\w])(?:async\s+)?(\w+)\s*\(/g;
      let mm;
      let foundMethod = null;
      while ((mm = methodMatch.exec(rest)) !== null) {
        const name = mm[1];
        if (
          [
            'Get',
            'Post',
            'Patch',
            'Delete',
            'All',
            'Head',
            'UseGuards',
            'Header',
            'Body',
            'Query',
            'Req',
            'Res',
            'Inject',
            'Param',
            'ZodValidationPipe',
          ].includes(name)
        ) {
          continue;
        }
        foundMethod = name;
        break;
      }

      if (foundMethod) {
        const httpMethod = decorator === 'All' ? 'POST/PATCH/DELETE' : decorator.toUpperCase();
        const fullMethodName = `${className}.${foundMethod}`;
        const fullPathPattern =
          '/' + [prefix, routePath].filter(Boolean).join('/').replace(/\/+/g, '/');
        const key = `${httpMethod} ${fullPathPattern}`;

        if (!extractedRoutes[fullMethodName]) {
          extractedRoutes[fullMethodName] = new Set();
        }
        extractedRoutes[fullMethodName].add(key);
      }
    }
  });

  ownerWiringRows.forEach((row, index) => {
    const pathVal = row['current HTTP method/path'];
    const methodVal = row['current controller method'];
    const permVal = row['actual permission string'];

    if (!pathVal || !methodVal || !permVal) {
      logError(`Row ${index + 2}: Missing path, controller method, or permission.`);
      wiringErrors++;
      return;
    }

    if (pathVal.includes('/lnpr/')) {
      logError(
        `Row ${index + 2}: Route path uses incorrect namespace '/lnpr/' instead of '/lpr/'.`,
      );
      wiringErrors++;
    }

    // Verify controller method exists in source
    const methodSet = extractedRoutes[methodVal];
    if (!methodSet) {
      logError(`Row ${index + 2}: Controller method '${methodVal}' not found in source code.`);
      wiringErrors++;
      return;
    }

    // Verify route matches
    const normalizePath = (p) => p.replace(/:[a-zA-Z0-9_]+/g, ':param').replace(/\*/g, 'wildcard');
    const normCSVPath = normalizePath(pathVal);

    let matched = false;
    for (const extPath of methodSet) {
      if (normalizePath(extPath) === normCSVPath) {
        matched = true;
        break;
      }
    }

    if (!matched) {
      logError(
        `Row ${index + 2}: Method/Path mismatch. CSV says '${pathVal}' maps to '${methodVal}', but source code maps to: ${Array.from(methodSet).join(', ')}`,
      );
      wiringErrors++;
    }
  });

  if (wiringErrors > 0) {
    logError(`Owner wiring map validation failed with ${wiringErrors} errors.`);
    hasFailed = true;
  } else {
    log('Success: Owner wiring map matches controller source code perfectly.');
  }

  // 9. CHECK 7: VALIDATE DESIGN CONTRACT COMPILATION
  log('Validating design contracts compile/parse cleanly...');
  const contractsSrcDir = path.join(projectRoot, 'docs/mobile-v1/takeover/contracts');
  const tempDir = path.join(projectRoot, 'docs/mobile-v1/takeover/tools/temp_contracts');

  try {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    fs.mkdirSync(tempDir, { recursive: true });

    const mdFiles = fs.readdirSync(contractsSrcDir).filter((f) => f.endsWith('.md'));
    if (mdFiles.length === 0) {
      logError('No design contract markdown files found.');
      hasFailed = true;
    }

    // Extract fenced typescript from markdown
    mdFiles.forEach((f) => {
      const content = fs.readFileSync(path.join(contractsSrcDir, f), 'utf8');
      const regex = /```typescript([\s\S]*?)```/g;
      const match = regex.exec(content);
      if (match && match[1]) {
        const tsCode = match[1];
        const tsFileName = f.replace('.md', '.ts');
        fs.writeFileSync(path.join(tempDir, tsFileName), tsCode, 'utf8');
      } else {
        logError(`Could not find typescript code block in contract ${f}`);
        hasFailed = true;
      }
    });

    // Write temp tsconfig
    const tsconfig = {
      compilerOptions: {
        target: 'es2022',
        module: 'commonjs',
        moduleResolution: 'node',
        strict: true,
        skipLibCheck: true,
        allowSyntheticDefaultImports: true,
      },
    };
    fs.writeFileSync(
      path.join(tempDir, 'tsconfig.json'),
      JSON.stringify(tsconfig, null, 2),
      'utf8',
    );

    // Run tsc
    log('Running TypeScript compiler over design contracts...');
    try {
      execSync('pnpm exec tsc --noEmit --project docs/mobile-v1/takeover/tools/temp_contracts', {
        cwd: projectRoot,
        stdio: 'pipe',
      });
      log('Success: Design contracts compiled perfectly without errors.');
    } catch (tscErr) {
      logError(
        `TypeScript compile error: \n${tscErr.stdout ? tscErr.stdout.toString() : tscErr.message}`,
      );
      hasFailed = true;
    }
  } catch (tempErr) {
    logError(`Design contract check setup failed: ${tempErr.message}`);
    hasFailed = true;
  } finally {
    // Clean temp folder
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  // 10. CHECK 8: SECURITY AUDIT (SECRETS & PRIVATE URLS)
  log('Scanning artifacts for secrets or private URLs...');
  let secretErrors = 0;
  const takeoverDir = path.join(projectRoot, 'docs/mobile-v1/takeover');
  const allTakeoverFiles = [];

  function recurseFiles(dir) {
    const list = fs.readdirSync(dir);
    list.forEach((file) => {
      const fullPath = path.join(dir, file);
      const stat = fs.statSync(fullPath);
      if (stat && stat.isDirectory()) {
        recurseFiles(fullPath);
      } else {
        allTakeoverFiles.push(fullPath);
      }
    });
  }
  recurseFiles(takeoverDir);

  allTakeoverFiles.forEach((file) => {
    if (
      file.endsWith('.pdf') ||
      file.endsWith('.png') ||
      file.includes('temp_contracts') ||
      file.includes('validate-checkback1.mjs')
    )
      return;
    const content = fs.readFileSync(file, 'utf8');

    // Check private IPs (excluding localhost/127.0.0.1)
    const privateIpRegex = /\b(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+|192\.168\.\d+)\.\d+\b/g;
    if (privateIpRegex.test(content)) {
      logError(`File ${path.basename(file)}: Contains private IP addresses.`);
      secretErrors++;
    }

    // Check credentials/passwords/secrets
    const secretKeywords = ['password', 'client_secret', 'private_key', 'api_key', 'token'];
    secretKeywords.forEach((kw) => {
      // Find assignment strings: e.g. private_key = "...", token: "..."
      const assignRegex = new RegExp(`${kw}\\s*[:=]\\s*['"][a-zA-Z0-9+/=_-]{16,}['"]`, 'i');
      if (assignRegex.test(content)) {
        logError(`File ${path.basename(file)}: Potentially contains hardcoded secret for '${kw}'`);
        secretErrors++;
      }
    });
  });

  if (secretErrors > 0) {
    logError(`Security scan failed with ${secretErrors} potential issues.`);
    hasFailed = true;
  } else {
    log('Success: Security scan completed with zero issues.');
  }

  // FINAL RESOLUTION
  if (hasFailed) {
    logError('Validation FAILED.');
    process.exit(1);
  } else {
    log('All checks PASSED successfully! The takeover branch is perfectly clean.');
    process.exit(0);
  }
}

run().catch((err) => {
  logError(`Fatal exception: ${err.message}`);
  process.exit(1);
});
