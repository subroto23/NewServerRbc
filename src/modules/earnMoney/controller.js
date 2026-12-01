const { earnsCollection } = require("../../Dbconfig/DatabaseConfig");
const { createFinanceController } = require("../financeController");

const earn = createFinanceController(earnsCollection, {
  date: "earnDate",
  person: "senderName",
  details: "earnDetails",
  value: "earnValue",
});

module.exports = {
  createEarnController: earn.create,
  getAllEarnController: earn.list,
  getSingleEarnController: earn.getOne,
  updateEarnController: earn.update,
  deleteEarnController: earn.remove,
};
