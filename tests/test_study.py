import sys
from pathlib import Path
from decimal import Decimal
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "research"))
from study import read_scenario, evaluate, enumerate_plans, analyze
class ScenarioTests(unittest.TestCase):
    def setUp(self): self.config=read_scenario()
    def test_case(self):
        n,f,p=analyze(self.config)
        self.assertEqual((n,f),(307,61))
        self.assertEqual(set(p["payback_only"].service_gaps),{"R2:accessible","U2:available_hours","H1:on_time_pct"})
        self.assertEqual(p["service_constrained_npv"].ids,("H1A","R1A","R2A","U1A","U2A"))
        self.assertEqual(p["service_constrained_npv"].base_npv.quantize(Decimal(".01")),Decimal("823731.92"))
        self.assertEqual(p["service_constrained_downside"].ids,("H1C","R1B","R2A","U1B","U2A"))
        self.assertFalse(p["service_constrained_downside"].service_gaps)
        self.assertGreater(p["service_constrained_downside"].downside_npv,p["service_constrained_npv"].downside_npv)
    def test_budget_and_capacity(self):
        for p in enumerate_plans(self.config):
            self.assertLessEqual(p.cost,600000)
            self.assertLessEqual(p.staff,130)
    def test_no_feasible_plan_below_required_spend(self):
        self.config["budget_inr"]=184999
        _,f,p=analyze(self.config)
        self.assertEqual(f,0)
        self.assertIsNone(p["service_constrained_npv"])
        self.config["budget_inr"]=185000
        _,f,p=analyze(self.config)
        self.assertGreaterEqual(f,1)
        self.assertEqual(p["service_constrained_npv"].ids,("R1A","R2A"))
    def test_unpaid_access_work_has_cost_and_protects_service(self):
        action=next(a for a in self.config["actions"] if a["id"]=="R2A")
        p=evaluate(self.config,[action])
        self.assertEqual(p.base_saving,-1500)
        self.assertNotIn("R2:accessible",p.service_gaps)
        self.assertIn("R1:available_hours",p.service_gaps)
    def test_zero_capital_shortcut_not_service_feasible(self):
        a=next(a for a in self.config["actions"] if a["id"]=="U2B")
        p=evaluate(self.config,[a])
        self.assertEqual(p.cost,0)
        self.assertIn("U2:available_hours",p.service_gaps)
if __name__=="__main__": unittest.main()
