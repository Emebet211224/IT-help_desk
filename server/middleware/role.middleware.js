
function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        message: "Please log in first."
      });
    }

    if (!allowedRoles.includes(Number(req.user.role_id))) {
      return res.status(403).json({
        message: "You do not have permission to access this resource."
      });
    }

    next();
  };
}

module.exports = authorizeRoles;
