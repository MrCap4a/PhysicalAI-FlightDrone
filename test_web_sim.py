import unittest
from web_app import Experiment, MIN_FREQUENCY, MAX_FREQUENCY
from unittest.mock import patch
from web_app import planning
from lab_core import HEIGHT

class ExperimentTests(unittest.TestCase):
    def test_initial_state(self):
        sim=Experiment()
        self.assertAlmostEqual(sim.snapshot()["z"], HEIGHT)
        self.assertEqual(sim.snapshot()["frequency"], 500)

    def test_interactive_parameters(self):
        sim=Experiment()
        sim.configure({"type":"config","wind":1.2,"frequency":100,"fault":True})
        self.assertEqual(sim.snapshot()["wind"], 1.2)
        self.assertEqual(sim.snapshot()["frequency"], 100)
        self.assertTrue(sim.snapshot()["fault"])

    def test_pause_reset(self):
        sim=Experiment()
        sim.tick(.04)
        sim.configure({"type":"pause"})
        old=sim.snapshot()["time"]
        sim.tick(.04)
        self.assertEqual(sim.snapshot()["time"],old)
        sim.configure({"type":"reset"})
        self.assertEqual(sim.snapshot()["time"],0)
        self.assertAlmostEqual(sim.snapshot()["z"], HEIGHT)

    def test_frequency_range(self):
        sim=Experiment()
        for f in (MIN_FREQUENCY, 137, 333, 500, 997, MAX_FREQUENCY):
            sim.configure({"type":"config","frequency":f})
            self.assertEqual(sim.snapshot()["frequency"],f)
        sim.configure({"type":"config","frequency":0,"wind":9999})
        self.assertEqual(sim.snapshot()["frequency"],MAX_FREQUENCY)
        self.assertEqual(sim.snapshot()["wind"],2.0)

    def test_intermediate_frequency(self):
        sim=Experiment()
        sim.configure({"type":"config","frequency":137})
        with patch("web_app.planning", wraps=planning) as scheduled:
            for _ in range(25):
                sim.tick(.04)
            self.assertEqual(scheduled.call_count,137)

if __name__=="__main__":
    unittest.main()
