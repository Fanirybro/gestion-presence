import unittest
from unittest.mock import patch
import numpy as np

from passive import live_score, verify_passive
from main import PassiveRequest, verify_passive_face


class PassiveTest(unittest.TestCase):
    def test_model_loads(self):
        score = live_score(np.zeros((320, 240, 3), np.uint8), [50, 40, 100, 140])
        self.assertTrue(0 <= score <= 1)

    def sequence(self, scores, embeddings=None, frames=(1, 2, 3)):
        embeddings = embeddings or [[1., 0.]] * 3
        with patch("passive.decode_base64_image", side_effect=lambda n: np.full((96, 96, 3), n, np.uint8)), \
                patch("passive.inspect_frame", side_effect=list(zip(embeddings, scores))):
            return verify_passive(frames)

    def test_accept_three_consistent_frames(self):
        self.assertEqual(self.sequence([.90, .99, .95]), [1., 0.])

    def test_reject_single_low_or_invalid_score(self):
        for p in (.02, .89, float("nan")):
            with self.assertRaisesRegex(ValueError, "Vivacité"):
                self.sequence([.99, p, .99])

    def test_reject_identity_change(self):
        with self.assertRaisesRegex(ValueError, "même visage"):
            self.sequence([.99] * 3, [[1., 0.], [1., 0.], [0., 1.]])

    def test_reject_duplicate_pixels(self):
        with self.assertRaisesRegex(ValueError, "figée"):
            self.sequence([.99] * 3, frames=(1, 2, 1))

    def test_compression_noise_is_not_motion(self):
        images = [np.zeros((96, 96, 3), np.uint8) for _ in range(3)]
        for index, image in enumerate(images):
            image[:4, :4] = index
        with patch("passive.decode_base64_image", side_effect=images), \
                patch("passive.inspect_frame", return_value=([1., 0.], .99)):
            with self.assertRaisesRegex(ValueError, "figée"):
                verify_passive(["a", "b", "c"])

    def test_rejection_skips_matching(self):
        request = PassiveRequest(frames=["a", "b", "c"], known_faces=[])
        with patch("main.verify_passive", side_effect=ValueError("Refus")), \
                patch("main.verify_face_match") as match:
            result = verify_passive_face(request)
            self.assertFalse(result["liveness_verified"])
            self.assertFalse(result["match"])
            match.assert_not_called()
