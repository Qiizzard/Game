"""Unit tests for the pure logic: title normalization, price parsing,
scoring, and DB lifecycle. Stdlib only — run with:

    python3 -m unittest discover -s tests -v
"""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import comp_finder
import deal_engine
import fb_scraper

DEAL_CFG = {
    "min_profit": 100, "min_margin_pct": 40,
    "ebay_fee_pct": 0.13, "shipping_estimate": 20, "min_comp_sample": 3,
}


class TestNormalizeTitle(unittest.TestCase):
    def test_strips_condition_words(self):
        self.assertEqual(
            comp_finder.normalize_title("Like New DeWalt DCD791 Drill - MUST GO obo!!"),
            "dewalt dcd791 drill",
        )

    def test_caps_tokens(self):
        out = comp_finder.normalize_title("one two three four five six seven eight nine ten")
        self.assertEqual(len(out.split()), 8)

    def test_empty(self):
        self.assertEqual(comp_finder.normalize_title("NEW!! MUST SELL!!"), "")


class TestPriceParsing(unittest.TestCase):
    def test_ebay_simple(self):
        self.assertEqual(comp_finder.parse_price("C $1,234.56"), 1234.56)

    def test_ebay_range_midpoint(self):
        self.assertEqual(comp_finder.parse_price("C $20.00 to C $40.00"), 30.0)

    def test_ebay_none(self):
        self.assertIsNone(comp_finder.parse_price("Free shipping"))

    def test_fb_price(self):
        self.assertEqual(fb_scraper.parse_price_text("CA$1,250"), 1250.0)

    def test_fb_card(self):
        card = fb_scraper.parse_card(
            "/marketplace/item/123456789/?ref=search",
            ["CA$150", "CA$200", "DeWalt 20V drill kit", "Victoria, BC"],
            "https://img.example/x.jpg", "dewalt",
        )
        self.assertEqual(card["fb_listing_id"], "123456789")
        self.assertEqual(card["price"], 150.0)  # first price = current, not strikethrough
        self.assertEqual(card["title"], "DeWalt 20V drill kit")
        self.assertEqual(card["location"], "Victoria, BC")

    def test_fb_card_no_id(self):
        self.assertIsNone(fb_scraper.parse_card("/marketplace/category/tools", ["x"], None, "k"))


class TestBlocklist(unittest.TestCase):
    def test_word_boundary(self):
        bl = ["couch", "baby"]
        self.assertTrue(fb_scraper.is_blocklisted("Comfy couch, barely used", bl))
        self.assertTrue(fb_scraper.is_blocklisted("Baby stroller", bl))
        # 'babylock serger' should not match 'baby' on a word boundary
        self.assertFalse(fb_scraper.is_blocklisted("Babylock serger sewing machine", bl))


class TestScoring(unittest.TestCase):
    def test_profit_and_margin(self):
        # comp 400 * 0.87 = 348; - 20 shipping - 100 price = 228 profit, 228%
        profit, margin = deal_engine.compute_profit(100, 400, DEAL_CFG)
        self.assertEqual(profit, 228.0)
        self.assertEqual(margin, 228.0)

    def test_free_item(self):
        profit, margin = deal_engine.compute_profit(0, 200, DEAL_CFG)
        self.assertGreater(profit, 0)
        self.assertEqual(margin, 999.0)

    def test_is_deal_thresholds(self):
        self.assertTrue(deal_engine.is_deal(228, 228, 10, DEAL_CFG))
        self.assertFalse(deal_engine.is_deal(99, 228, 10, DEAL_CFG))    # under $ floor
        self.assertFalse(deal_engine.is_deal(228, 39, 10, DEAL_CFG))    # under % floor
        self.assertFalse(deal_engine.is_deal(228, 228, 2, DEAL_CFG))    # too few comps

    def test_confidence(self):
        self.assertEqual(deal_engine.confidence_label(10, 100, 20), "high")
        self.assertEqual(deal_engine.confidence_label(5, 100, 40), "medium")
        self.assertEqual(deal_engine.confidence_label(2, 100, 5), "low")
        self.assertEqual(deal_engine.confidence_label(10, 100, 70), "low")  # wide variance

    def test_summarize_trims_outliers(self):
        prices = [90, 95, 100, 100, 105, 105, 110, 115, 2000]
        median, n, stddev = deal_engine.summarize_prices(prices)
        self.assertEqual(n, 8)          # 2000 trimmed by IQR
        self.assertLess(stddev, 20)
        self.assertAlmostEqual(median, 102.5, places=1)


class TestDbLifecycle(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.conn = deal_engine.connect(self.tmp.name)
        self.listing = {
            "fb_listing_id": "111", "title": "DeWalt drill", "price": 100.0,
            "url": "https://facebook.com/marketplace/item/111/",
            "image_url": None, "location": "Victoria, BC",
            "posted_date": None, "keyword": "dewalt",
        }

    def tearDown(self):
        self.conn.close()
        os.unlink(self.tmp.name)

    def _row(self):
        return self.conn.execute("SELECT * FROM listings WHERE fb_listing_id='111'").fetchone()

    def test_insert_then_flag(self):
        self.assertTrue(deal_engine.upsert_listing(self.conn, self.listing))
        self.assertFalse(deal_engine.upsert_listing(self.conn, self.listing))  # re-sighting

        comp = {"median": 400.0, "sample_size": 12, "stddev": 30.0, "source": "test"}
        flagged = deal_engine.apply_comp(self.conn, "111", comp, DEAL_CFG)
        self.assertTrue(flagged)
        row = self._row()
        self.assertEqual(row["status"], "flagged")
        self.assertEqual(row["profit_estimate"], 228.0)
        self.assertEqual(row["confidence"], "high")

    def test_price_drop_clears_score(self):
        deal_engine.upsert_listing(self.conn, self.listing)
        comp = {"median": 150.0, "sample_size": 5, "stddev": 10.0, "source": "test"}
        deal_engine.apply_comp(self.conn, "111", comp, DEAL_CFG)  # not a deal at $100
        self.assertEqual(self._row()["status"], "active")

        dropped = dict(self.listing, price=20.0)
        deal_engine.upsert_listing(self.conn, dropped)
        row = self._row()
        self.assertEqual(row["price"], 20.0)
        self.assertIsNone(row["profit_estimate"])  # needs re-scoring
        self.assertEqual(len(deal_engine.listings_needing_comps(self.conn, 7)), 1)

    def test_mark_gone_and_resurrect(self):
        deal_engine.upsert_listing(self.conn, self.listing)
        self.conn.execute("UPDATE listings SET last_seen='2020-01-01T00:00:00Z'")
        self.conn.commit()
        self.assertEqual(deal_engine.mark_gone(self.conn, 7), 1)
        self.assertEqual(self._row()["status"], "gone")

        deal_engine.upsert_listing(self.conn, self.listing)  # reappears in search
        self.assertEqual(self._row()["status"], "active")

    def test_comp_cache_roundtrip(self):
        comp = {"median": 99.0, "sample_size": 7, "stddev": 12.0, "source": "test"}
        deal_engine.store_comp(self.conn, "dewalt drill", comp)
        cached = deal_engine.cached_comp(self.conn, "dewalt drill", 7)
        self.assertEqual(cached["median"], 99.0)
        self.conn.execute("UPDATE comp_cache SET fetched_at='2020-01-01T00:00:00Z'")
        self.conn.commit()
        self.assertIsNone(deal_engine.cached_comp(self.conn, "dewalt drill", 7))  # expired


if __name__ == "__main__":
    unittest.main()
