const router = require("express").Router();
const { body } = require("express-validator");
const rateLimit = require("express-rate-limit");
const validate = require("../middleware/validate");
const { protect } = require("../middleware/auth");
const c = require("../controllers/walletController");

const topupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { success: false, message: "Too many attempts, please try again shortly" },
});

router.use(protect);
router.get("/", c.get);
router.post("/topup", topupLimiter, [body("amount").isInt({ min: 1, max: 1000000 }).withMessage("Enter a valid amount")], validate, c.topup);
router.post(
  "/topup/verify",
  topupLimiter,
  [body("razorpay_order_id").notEmpty(), body("razorpay_payment_id").notEmpty(), body("razorpay_signature").notEmpty()],
  validate,
  c.verify,
);

module.exports = router;
