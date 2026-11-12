import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from openpyxl import Workbook

ROOT=Path(__file__).resolve().parent.parent
SPEC=importlib.util.spec_from_file_location('provision_sagi',ROOT/'scripts/sagi/provision_workspace_secrets.py')
script=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(script)
MANIFEST=ROOT/'src/features/sagi/workspaces.json'

class SagiSecretProvisionTest(unittest.TestCase):
 def workbook(self,root,*,remove=None,unknown=False,duplicate=False):
  manifest=json.loads(MANIFEST.read_text(encoding='utf-8'))
  wb=Workbook();ws=wb.active;ws.title='AccountsConfig'
  ws.append(['enabled','workflow_group','workspace_label','api_key','destination_file_name','destination_table_name','page_size','load_mode','notes'])
  for i,item in enumerate(manifest):
   if item['label']==remove:continue
   key='test-credential-only-'+str(i).zfill(40)
   if duplicate and i==1:key='test-credential-only-'+str(0).zfill(40)
   ws.append(['Yes',item['workflowGroup'],item['label'],key,None,None,999,'upsert_by_date',None])
  if unknown:ws.append(['Yes','WF1','SAGI_unknown','test-notrealkey01234567890',None,None,999,'upsert_by_date',None])
  path=Path(root)/'fixture.xlsx';wb.save(path)
  return path

 def test_all_33_credentials_match_manifest_and_payload_contains_no_contact_data(self):
  with tempfile.TemporaryDirectory() as root:
   workbook=self.workbook(root)
   keys=script.load_verified_keys(workbook,MANIFEST)
   self.assertEqual(len(keys),33)
   wrapped=script.secret_bulk_payload(keys)
   outer=json.loads(wrapped)
   self.assertEqual(set(outer),{'SAGI_WORKSPACE_KEYS_JSON'})
   self.assertEqual(json.loads(outer['SAGI_WORKSPACE_KEYS_JSON']),keys)

 def test_fail_closed_on_incomplete_or_unknown_workspace_or_duplicate_key(self):
  with tempfile.TemporaryDirectory() as root:
   for opts in ({'remove':'SAGI_Bremer'},{'unknown':True},{'duplicate':True}):
    path=self.workbook(root,**opts)
    with self.assertRaises(script.ProvisionError):script.load_verified_keys(path,MANIFEST)

 def test_wrangler_uses_single_bulk_secret_and_does_not_put_key_in_arguments(self):
  keys={x['label']:'fake-'+str(i).zfill(40) for i,x in enumerate(json.loads(MANIFEST.read_text()))}
  inputs=[]
  def fake_run(argv,**kwargs):
   inputs.append((argv,kwargs))
   return subprocess.CompletedProcess(argv,0,stdout='ok',stderr='')
  script.install_with_wrangler(keys,wrangler='/fake/wrangler',activate=False,runner=fake_run)
  self.assertEqual(len(inputs),1)
  argv,opts=inputs[0]
  self.assertEqual(argv[:4],['/fake/wrangler','versions','secret','bulk'])
  self.assertNotIn('fake-',str(argv))
  self.assertEqual(len(json.loads(json.loads(opts['input'])['SAGI_WORKSPACE_KEYS_JSON'])),33)
  self.assertTrue(opts['capture_output'])
  inputs.clear()
  script.install_with_wrangler(keys,wrangler='/fake/wrangler',activate=True,runner=fake_run)
  self.assertEqual(inputs[0][0][:3],['/fake/wrangler','secret','bulk'])

if __name__=='__main__':unittest.main()
