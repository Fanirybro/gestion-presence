import unittest
from unittest.mock import patch
from dataclasses import replace
from types import SimpleNamespace

import numpy as np

import active
from active import Pose, validate_rotation, pose_from_result


class ActiveChallengeTest(unittest.TestCase):
    def setUp(self):
        active._challenges.clear()
        self.front = Pose(0, 0.5, 0.5, 0.3, 0.4)

    def samples(self, angles):
        return [(replace(self.front, yaw=angle), bytes([i])) for i, angle in enumerate(angles)]

    def test_both_directions(self):
        for direction, sign in (("left", 1), ("right", -1)):
            validate_rotation(self.front, direction, self.samples([sign * x for x in (0, 4, 8, 15, 20, 25, 26, 27)]))

    def test_wrong_direction(self):
        with self.assertRaisesRegex(ValueError, "Mauvaise direction"):
            validate_rotation(self.front, "left", self.samples([0, -4, -8, -15, -20, -25, -26, -27]))

    def test_no_turn_and_single_frame_rejected(self):
        for angles in [[0] * 8, [0, 0, 0, 0, 0, 0, 0, 25]]:
            with self.assertRaisesRegex(ValueError, "Mouvement non validé"):
                validate_rotation(self.front, "left", self.samples(angles))

    def test_frozen_last_frame_rejected(self):
        captures = self.samples([0, 4, 8, 15, 20, 25, 26, 27])
        for i in (6, 7):
            captures[i] = (captures[5][0], captures[5][1])
        with self.assertRaisesRegex(ValueError, "Mouvement non validé"):
            validate_rotation(self.front, "left", captures)

    def test_preemptive_turn_rejected(self):
        with self.assertRaisesRegex(ValueError, "apparition"):
            validate_rotation(self.front, "left", self.samples([25] * 8))

    def test_spatial_discontinuity_rejected(self):
        captures = self.samples([0, 4, 8, 15, 20, 25, 26, 27])
        captures[3] = (replace(captures[3][0], x=0.85), b"jump")
        with self.assertRaisesRegex(ValueError, "cadre"):
            validate_rotation(self.front, "left", captures)

    def test_matrix_yaw_and_face_count(self):
        angle = np.radians(25)
        matrix = np.array([[np.cos(angle), 0, np.sin(angle), 0],
                           [0, 1, 0, 0],
                           [-np.sin(angle), 0, np.cos(angle), 0],
                           [0, 0, 0, 1]])
        landmarks = [SimpleNamespace(x=x, y=y) for x, y in [(0.3, 0.3), (0.7, 0.7)]]
        result = SimpleNamespace(face_landmarks=[landmarks], facial_transformation_matrixes=[matrix])
        self.assertAlmostEqual(pose_from_result(result).yaw, 25)
        result.face_landmarks.append(landmarks)
        with self.assertRaisesRegex(ValueError, "seul visage"):
            pose_from_result(result)

    def start(self, detect, identify):
        detect.return_value = self.front
        identify.return_value = ([1.0, 0.0], 0.0)
        with patch("active.secrets.choice", return_value="left"):
            return active.start_challenge("front", [{"user_id": 42, "embedding": [1.0, 0.0]}], 0.55)

    @patch("active.decode_base64_image")
    @patch("active.detect_pose")
    @patch("active.describe_face")
    def test_identification_only_once_and_single_use(self, identify, detect, decode):
        initial = self.start(detect, identify)
        self.assertTrue(initial["challenge_required"])
        self.assertNotIn("liveness_verified", initial)
        detect.side_effect = [pose for pose, _ in self.samples([0, 4, 8, 15, 20, 25, 26, 27])]
        decode.side_effect = [np.full((2, 2, 3), i, dtype=np.uint8) for i in range(8)]
        result = active.finish_challenge(initial["challenge_id"], ["frame"] * 8)
        self.assertTrue(result["liveness_verified"])
        self.assertEqual(result["user_id"], 42)
        identify.assert_called_once()
        with self.assertRaisesRegex(ValueError, "déjà utilisé"):
            active.finish_challenge(initial["challenge_id"], ["frame"] * 8)

    @patch("active.decode_base64_image")
    @patch("active.detect_pose")
    @patch("active.describe_face")
    def test_expired_or_incomplete_challenge(self, identify, detect, decode):
        first = self.start(detect, identify)
        with patch("active.monotonic", return_value=active.monotonic() + 100):
            with self.assertRaisesRegex(ValueError, "expiré"):
                active.finish_challenge(first["challenge_id"], ["frame"] * 8)
        second = self.start(detect, identify)
        with self.assertRaisesRegex(ValueError, "incomplète"):
            active.finish_challenge(second["challenge_id"], ["frame"] * 3)
        with self.assertRaisesRegex(ValueError, "déjà utilisé"):
            active.finish_challenge(second["challenge_id"], ["frame"] * 8)

    @patch("active.decode_base64_image")
    @patch("active.detect_pose")
    @patch("active.describe_face")
    def test_unknown_face_never_gets_challenge(self, identify, detect, decode):
        detect.return_value = self.front
        identify.return_value = ([1.0, 0.0], 0)
        result = active.start_challenge("front", [{"user_id": 1, "embedding": [0.0, 1.0]}], 0.55)
        self.assertFalse(result["match"])
        self.assertFalse(result["challenge_required"])
        self.assertFalse(active._challenges)


if __name__ == "__main__":
    unittest.main()
