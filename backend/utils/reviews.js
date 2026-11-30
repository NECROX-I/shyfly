const mongoose = require("mongoose");
const Review = require("../models/Review");
const Product = require("../models/Product");

// Re-count a product's star rating from its visible (not hidden) reviews.
exports.recompute = async (productId) => {
  const [agg] = await Review.aggregate([
    {
      $match: {
        product: new mongoose.Types.ObjectId(String(productId)),
        isHidden: { $ne: true },
      },
    },
    { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
  ]);
  const rating = agg
    ? { avg: Math.round(agg.avg * 10) / 10, count: agg.count }
    : { avg: 0, count: 0 };
  await Product.updateOne({ _id: productId }, { $set: { rating } });
  return rating;
};
