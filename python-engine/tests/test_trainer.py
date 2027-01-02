"""Unit tests for the local LoRA training worker (zero GPU required)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from trainer import (
    estimate_model_params_billions,
    get_training_capabilities,
    parse_jsonl_records,
    resolve_job_dir,
    validate_hardware_for_model,
    validate_job_id,
)


class TestLocalLoraTrainer(unittest.TestCase):
    def test_capabilities_honest_shape(self):
        caps = get_training_capabilities()
        for key in (
            "cuda_available",
            "vram_gb",
            "dependencies_installed",
            "max_feasible_model_size",
            "note",
        ):
            self.assertIn(key, caps)
        self.assertIsInstance(caps["cuda_available"], bool)
        self.assertIsInstance(caps["dependencies_installed"], bool)

    def test_job_id_and_path_traversal_guard(self):
        self.assertEqual(validate_job_id("ftj_abc123"), "ftj_abc123")
        with self.assertRaises(ValueError):
            validate_job_id("../escape")
        with self.assertRaises(ValueError):
            resolve_job_dir("../../etc/passwd")

    def test_cpu_guardrail_refuses_large_models(self):
        fake_cpu_caps = {
            "dependencies_installed": True,
            "cuda_available": False,
        }
        with self.assertRaises(RuntimeError):
            validate_hardware_for_model("meta-llama/Llama-3.1-8B-Instruct", fake_cpu_caps)
        warning = validate_hardware_for_model("Qwen/Qwen2.5-0.5B-Instruct", fake_cpu_caps)
        self.assertIsNotNone(warning)
        self.assertIn("CPU_ONLY_WARNING", warning or "")

    def test_cpu_guardrail_refuses_missing_deps(self):
        fake_missing = {"dependencies_installed": False, "cuda_available": False}
        with self.assertRaises(RuntimeError):
            validate_hardware_for_model("Qwen/Qwen2.5-0.5B-Instruct", fake_missing)

    def test_parse_jsonl_chat_and_instruction(self):
        sample = (
            '{"messages": [{"role": "user", "content": "Hi"}, {"role": "assistant", "content": "Hello"}]}\n'
            '{"prompt": "What is OriginZero?", "completion": "An AI infrastructure platform."}\n'
        )
        rows = parse_jsonl_records(sample)
        self.assertEqual(len(rows), 2)
        self.assertIn("user: Hi", rows[0]["text"])
        self.assertIn("OriginZero", rows[1]["text"])

    def test_estimate_model_params(self):
        self.assertEqual(estimate_model_params_billions("meta-llama/Llama-3.1-8B-Instruct"), 8.0)
        self.assertEqual(estimate_model_params_billions("Qwen/Qwen2.5-0.5B-Instruct"), 0.5)
        self.assertIsNone(estimate_model_params_billions("unknown-custom-model"))


if __name__ == "__main__":
    unittest.main()
