import diagnostics from './diagnostics.js';
import sharepointUploadProbe from './sharepointUploadProbe.js';
import mappingAdmin from './mappingAdmin.js';
import adminDrive from './adminDrive.js';
import qfrHealth from './qfrHealth.js';
import aiUsage from './aiUsage.js';
import lineCardAdminHelp from './lineCardAdminHelp.js';

export const ADMIN_FEATURES = Object.freeze([
  diagnostics,
  sharepointUploadProbe,
  mappingAdmin,
  adminDrive,
  qfrHealth,
  aiUsage,
  lineCardAdminHelp
]);
