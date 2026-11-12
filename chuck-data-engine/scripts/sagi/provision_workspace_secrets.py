#!/usr/bin/env python3
"""Provision all 33 SAGI credentials as ONE Cloudflare secret without printing keys.

No key values are written to files, command arguments, GitHub, or CI logs.
By default this only validates the workbook, and makes no API calls.
"""
import argparse
import os
import json
import re
import subprocess
from pathlib import Path

from openpyxl import load_workbook

ROOT=Path(__file__).resolve().parents[2]
MANIFEST=ROOT/'src/features/sagi/workspaces.json'
WORKER='chuck-data-engine'
SECRET='SAGI_WORKSPACE_KEYS_JSON'

class ProvisionError(Exception):
 pass


def load_verified_keys(workbook,manifest_path=MANIFEST):
 try:
  manifest=json.loads(Path(manifest_path).read_text(encoding='utf-8'))
  allowed={x['label']:x['workflowGroup'] for x in manifest}
  if len(allowed)!=33 or len(set(x.casefold() for x in allowed))!=33:
   raise ProvisionError('Invalid 33-workspace manifest')
  wb=load_workbook(workbook,read_only=True,data_only=True)
  sheet=wb['AccountsConfig']
  sheet.reset_dimensions()
  iterator=sheet.iter_rows(values_only=True)
  headings=[str(x or '').strip() for x in next(iterator)]
  required={'enabled','workspace_label','api_key','workflow_group'}
  if not required.issubset(headings):raise ProvisionError('Missing workbook configuration columns')
  items={}
  for values in iterator:
   row=dict(zip(headings,values))
   if str(row.get('enabled') or '').strip().lower()!='yes':continue
   label=str(row.get('workspace_label') or '').strip()
   group=str(row.get('workflow_group') or '').strip()
   key=row.get('api_key')
   if label not in allowed:raise ProvisionError('Unknown or incorrectly cased SAGI workspace label')
   if label in items:raise ProvisionError('Duplicate SAGI workspace configuration')
   if allowed[label]!=group:raise ProvisionError('Mismatched SAGI workspace workflow group')
   if not isinstance(key,str) or len(key)<16 or len(key)>256 or re.search(r'[\x00-\x1f\x7f]',key):
    raise ProvisionError('Missing or invalid SAGI key')
   items[label]=key
  missing=[name for name in allowed if name not in items]
  if missing:raise ProvisionError('SAGI workbook incomplete: expected 33 enabled workspace keys')
  if len(set(items.values()))!=len(items):raise ProvisionError('Duplicate SAGI keys detected')
  return {label:items[label] for label in allowed}
 except ProvisionError:raise
 except (OSError,ValueError,KeyError,StopIteration,TypeError) as e:
  raise ProvisionError('Workbook cannot be validated') from e
 finally:
  if 'wb' in locals():wb.close()


def secret_bulk_payload(keys):
 if len(keys)!=33:raise ProvisionError('Expected 33 configured SAGI keys')
 return json.dumps({SECRET:json.dumps(keys,separators=(',',':'),ensure_ascii=False)},ensure_ascii=False)


def install_with_wrangler(keys,*,wrangler='wrangler',activate=False,runner=subprocess.run):
 command=[str(wrangler),*(('secret','bulk') if activate else ('versions','secret','bulk')),
          '--name',WORKER,'--config',str(ROOT/'wrangler.jsonc')]
 try:
  result=runner(command,input=secret_bulk_payload(keys),capture_output=True,text=True,
                timeout=120,check=False)
 except (OSError,subprocess.TimeoutExpired) as err:
  raise ProvisionError('Cloudflare Wrangler secret transfer failed') from err
 if result.returncode!=0:
  raise ProvisionError('Cloudflare rejected the bulk secret upload (exit code '+str(result.returncode)+')')
 return True


def main():
 parser=argparse.ArgumentParser(description='Securely configure 33 SAGI workspaces on chuck-data-engine')
 parser.add_argument('--workbook',required=True,help='Local SAGI_Bridge_WF_Groups.xlsx file')
 group=parser.add_mutually_exclusive_group()
 group.add_argument('--stage',action='store_true',help='Stage the new secret Worker version without deploying')
 group.add_argument('--activate',action='store_true',help='Publish secret to the existing Cloudflare Worker')
 group.add_argument('--probe',action='store_true',help='Run one-page, two-call read-only API check for all 33 workspaces from this machine')
 parser.add_argument('--wrangler',default=str(ROOT/'node_modules/.bin'/('wrangler.cmd' if os.name=='nt' else 'wrangler')),help='Wrangler CLI executable')
 args=parser.parse_args()
 try:
  keys=load_verified_keys(args.workbook)
  if args.probe:
   env=os.environ.copy()
   env[SECRET]=json.dumps(keys,separators=(',',':'),ensure_ascii=False)
   command=['node',str(ROOT/'scripts/sagi/probe_all_workspaces.mjs')]
   output=subprocess.run(command,env=env,capture_output=True,text=True,timeout=600,check=False)
   if output.stdout:print(output.stdout)
   if output.returncode or not output.stdout:
    raise ProvisionError('SAGI API connection probe failed; raw credential and call bodies not printed')
  elif args.stage or args.activate:
   install_with_wrangler(keys,wrangler=args.wrangler,activate=args.activate)
   print('Cloudflare accepted one SAGI workspace secret containing 33 credentials; keys not displayed.')
  else:print('VALID: 33 enabled SAGI workspaces and 33 unique API keys; no Cloudflare changes made.')
 except ProvisionError as err:
  print('BLOCKED: '+str(err))
  raise SystemExit(1)

if __name__=='__main__':main()
