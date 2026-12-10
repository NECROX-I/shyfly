const router = require("express").Router();
const { protect, adminOnly } = require("../middleware/auth");
const { upload } = require("../config/cloudinary");
const c = require("../controllers/adminController");
const rc = require("../controllers/returnController");
const cc = require("../controllers/adminCustomersController");
const ic = require("../controllers/adminInsightsController");
const { audit } = require("../middleware/audit");

router.use(protect, adminOnly, audit);

router.get("/stats", c.stats);
router.post("/upload", upload.array("images", 8), c.uploadImages);

router.post("/products/bulk", c.bulkProducts);
router.route("/products").get(c.listProducts).post(c.createProduct);
router
  .route("/products/:id")
  .get(c.getProduct)
  .put(c.updateProduct)
  .delete(c.deleteProduct);

router.post(
  "/categories/upload-image",
  upload.single("image"),
  c.uploadCategoryImage,
);
router.route("/categories").get(c.listCategories).post(c.createCategory);
router.route("/categories/:id").put(c.updateCategory).delete(c.deleteCategory);

router.route("/orders").get(c.listOrders).post(c.createOrder);
router.put("/orders/:id", c.updateOrder);
router.post("/orders/:id/refund", c.refundOrder);
router.get("/orders/:id/invoice-link", c.invoiceLink);
router.post("/orders/:id/send-invoice", c.sendInvoiceEmail);
router.route("/settings").get(c.getSettings).put(c.updateSettings);

router.route("/coupons").get(c.listCoupons).post(c.createCoupon);
router.route("/coupons/:id").put(c.updateCoupon).delete(c.deleteCoupon);

router.get("/returns", rc.listReturns);
router.put("/returns/:id", rc.updateReturn);
router.get("/customers/export", cc.exportCsv);
router.get("/customers", cc.list);
router
  .route("/customers/:id")
  .get(cc.get)
  .put(cc.update)
  .delete(cc.remove);
router.post("/customers/:id/candies", cc.adjustCandies);
router.post("/customers/:id/wallet", cc.adjustWallet);
router.post("/customers/:id/reset-link", cc.resetLink);

router.get("/candies", ic.candies);
router.get("/reviews", ic.listReviews);
router.route("/reviews/:id").put(ic.updateReview).delete(ic.deleteReview);
router.get("/audit", ic.audit);

router.route("/admins").get(c.listAdmins).post(c.createAdmin);
router.put("/admins/:id", c.updateAdmin);
router.get("/setup-status", c.setupStatus);
router.get("/backup", c.backup);
router.get("/orders-export", c.ordersCsv);
router.get("/messages/export", c.messagesCsv);
router.post("/messages/read-all", c.readAllMessages);
router.get("/messages", c.messages);
router.put("/messages/:id/read", c.markMessage);
router.put("/messages/:id/unread", c.markMessage);
router.delete("/messages/:id", c.deleteMessage);

module.exports = router;
