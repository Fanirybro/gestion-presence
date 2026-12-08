import unittest
from unittest.mock import patch

from utils import verify_head_turn


class HeadTurnTest(unittest.TestCase):
    def check_sequence(self, poses, direction, embeddings=None):
        frames = ["frame"] * 8
        profile = [1.0, 0.0]
        embeddings = embeddings or [profile] * 8
        with patch("utils.decode_base64_image"), patch(
            "utils.describe_face", side_effect=list(zip(embeddings, poses))
        ):
            return verify_head_turn(frames, direction)

    def test_accepts_two_consecutive_frames_in_requested_direction(self):
        for direction, sign in (("left", 1), ("right", -1)):
            with self.subTest(direction=direction):
                poses = [sign * value for value in (0, 0.08, 0.16, 0.29, 0.32, 0.32, 0.32, 0.32)]
                self.assertEqual(self.check_sequence(poses, direction), [1.0, 0.0])

    def test_rejects_turn_in_opposite_direction(self):
        with self.assertRaisesRegex(ValueError, "Mouvement non validé"):
            self.check_sequence([0, -0.1, -0.2, -0.3, -0.31, -0.3, -0.3, -0.3], "left")

    def test_rejects_movement_seen_in_only_one_frame(self):
        with self.assertRaisesRegex(ValueError, "Mouvement non validé"):
            self.check_sequence([0, 0.1, 0.32, 0.1, 0.13, 0.15, 0.13, 0.1], "left")

    def test_rejects_identity_change(self):
        embeddings = [[1.0, 0.0]] * 3 + [[0.0, 1.0]] * 5
        with self.assertRaisesRegex(ValueError, "même visage"):
            self.check_sequence([0, 0.1, 0.2, 0.32, 0.35, 0.35, 0.35, 0.35], "left", embeddings)


if __name__ == "__main__":
    unittest.main()
