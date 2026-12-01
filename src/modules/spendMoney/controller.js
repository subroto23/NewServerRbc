const { spendCollection } = require("../../Dbconfig/DatabaseConfig");
const { createFinanceController } = require("../financeController");

const spend = createFinanceController(spendCollection, {
  date: "spendDate",
  person: "spenderName",
  details: "spendDetails",
  value: "spendValue",
}, { categories: ["rbc", "village", "bank"] });

module.exports = {
  createSpendController: spend.create,
  getAllSpendController: spend.list,
  getSingleSpendController: spend.getOne,
  updateSpendController: spend.update,
  deleteSpendController: spend.remove,
};
