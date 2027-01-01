const express = require("express");
const villagePeopleRoute =
  express.Router();
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { ACCESS } = require("../../lib/roles");
const VerifyToken = requireRole(ACCESS.members);
// মোছা: শুধু অ্যাডমিন (বা যাঁকে মোছার অনুমতি দেওয়া আছে), ওয়েবসাইটের মেনুর মতোই
const canDelete = requireRole(ACCESS.admin);

// router.param applies to every route below
const {
  createVillagePersonController,
  getAllVillagePeopleController,
  getSingleVillagePersonController,
  updateVillagePersonController,
  deleteVillagePersonController,
  addSpouseController,
  addChildController,
  getFamilyTreeController,
} = require("./controller");

// ======================================================
// CREATE PERSON
// ======================================================

villagePeopleRoute.param("id", validateObjectId);

villagePeopleRoute.post(
  "/",
  VerifyToken,
  createVillagePersonController
);

// ======================================================
// GET ALL PEOPLE
// ======================================================

villagePeopleRoute.get(
  "/",
  VerifyToken, // members only: personal data (phone, NID, blood group)
  getAllVillagePeopleController
);

// ======================================================
// GET SINGLE PERSON
// ======================================================

villagePeopleRoute.get(
  "/:id",
  VerifyToken, // members only: personal data (phone, NID, blood group)
  getSingleVillagePersonController
);

// ======================================================
// UPDATE PERSON
// ======================================================

villagePeopleRoute.put(
  "/:id",
  VerifyToken,
  updateVillagePersonController
);

// ======================================================
// DELETE PERSON
// ======================================================

villagePeopleRoute.delete(
  "/:id",
  canDelete,
  deleteVillagePersonController
);

// ======================================================
// ADD SPOUSE
// ======================================================

villagePeopleRoute.put(
  "/add-spouse/:id",
  VerifyToken,
  addSpouseController
);

// ======================================================
// ADD CHILD
// ======================================================

villagePeopleRoute.put(
  "/add-child/:id",
  VerifyToken,
  addChildController
);

// ======================================================
// FAMILY TREE
// ======================================================

villagePeopleRoute.get(
  "/family/tree/:id",
  VerifyToken, // members only: personal data (phone, NID, blood group)
  getFamilyTreeController
);

module.exports = villagePeopleRoute;