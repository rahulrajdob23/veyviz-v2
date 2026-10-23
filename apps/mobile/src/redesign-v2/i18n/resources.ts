import * as common from './catalogs/common';
import * as errors from './catalogs/errors';
import * as auth from './catalogs/auth';
import * as home from './catalogs/home';
import * as alerts from './catalogs/alerts';
import * as live from './catalogs/live';
import * as insights from './catalogs/insights';
import * as more from './catalogs/more';
import * as settings from './catalogs/settings';
import * as recordings from './catalogs/recordings';
import * as reports from './catalogs/reports';
import * as notifications from './catalogs/notifications';
import * as shell from './catalogs/shell';

const catalogs = { common, errors, auth, home, alerts, live, insights, more, settings, recordings, reports, notifications, shell };
export type TranslationNamespace = keyof typeof catalogs;
export const resources = {
  en: Object.fromEntries(Object.entries(catalogs).map(([name, catalog]) => [name, catalog.en])),
  ar: Object.fromEntries(Object.entries(catalogs).map(([name, catalog]) => [name, catalog.ar])),
};
