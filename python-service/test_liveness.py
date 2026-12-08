import unittest
from unittest.mock import patch

import numpy as np

from utils import select_pointage_face, verify_head_turn


class PointageFaceSelectionTest(unittest.TestCase):
    @staticmethod
    def detection(x, y, width, height):
        face = np.zeros(15)
        face[:4] = [x, y, width, height]
        face[8:10] = [x + width / 2, y + height / 2]
        return face

    def test_duplicate_and_small_background_face_do_not_block(self):
        main = self.detection(170, 130, 180, 200)
        duplicate = self.detection(175, 134, 176, 194)
        background = self.detection(410, 110, 55, 60)
        selected = select_pointage_face(np.array([duplicate, background, main]))
        np.testing.assert_array_equal(selected, main)

    def test_distinct_foreground_face_still_blocks(self):
        main = self.detection(170, 130, 180, 200)
        other = self.detection(355, 130, 130, 160)
        with self.assertRaisesRegex(ValueError, "Plusieurs visages"):
            select_pointage_face(np.array([main, other]))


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
            self.check_sequence([0, 0.1, 0.2, 0.1, 0.35, 0.35, 0.35, 0.35], "left", embeddings)

    def test_unreliable_face_in_requested_direction_prompts_smaller_turn(self):
        embeddings = [[1.0, 0.0]] * 3 + [[0.0, 1.0]] * 5
        for direction, sign in (("left", 1), ("right", -1)):
            with self.subTest(direction=direction):
                poses = [sign * value for value in (0, 0.1, 0.2, 0.6, 0.65, 0.65, 0.65, 0.65)]
                with self.assertRaisesRegex(ValueError, "Tournez moins la tête"):
                    self.check_sequence(poses, direction, embeddings)


if __name__ == "__main__":
    unittest.main()
