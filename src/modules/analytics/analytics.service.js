import prisma from '../../config/prisma.js';

/**
 * Admin platform analytics: how SMEs use the system (record keeping), opportunities created,
 * financing applications, and how financial institutions perform. Rankings are computed from
 * records created inside the selected period (days = 0 means all time).
 */

// Weight of each kind of record in an SME's usage score. Recording sales, expenses and stock
// is the core habit Elevata wants to build; applying for financing and running projects count more.
const SME_WEIGHTS = {
  sales: 3,
  ledgerEntries: 2,
  stockIntakes: 2,
  products: 1,
  projects: 3,
  applications: 5,
  activeDays: 4
};

const DECIDED = ['Approved', 'Rejected', 'Disbursed', 'Completed'];
const APPROVED = ['Approved', 'Disbursed', 'Completed'];

const dayKey = (date) => new Date(date).toISOString().slice(0, 10);

function smeTier(score, activeDays, periodDays) {
  if (score === 0) return 'Dormant';
  const span = periodDays || 90;
  const consistency = activeDays / Math.max(span, 1);
  if (score >= 150 && consistency >= 0.3) return 'Champion';
  if (score >= 50) return 'Active';
  return 'Occasional';
}

function countBy(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const k = row[key];
    if (!k) continue;
    map.set(k, (map.get(k) || 0) + 1);
  }
  return map;
}

class AnalyticsService {
  async getPlatformAnalytics({ days = 30 } = {}) {
    const periodDays = Number.isFinite(days) && days > 0 ? Math.min(days, 3650) : 0;
    const since = periodDays ? new Date(Date.now() - periodDays * 86400000) : null;
    const inPeriod = (field = 'createdAt') => (since ? { [field]: { gte: since } } : {});

    const [
      usersByRole,
      businesses,
      institutions,
      sales,
      ledgerEntries,
      stockIntakes,
      products,
      projects,
      applications,
      opportunities
    ] = await Promise.all([
      prisma.user.groupBy({ by: ['role'], _count: { _all: true } }),
      prisma.business.findMany({
        select: {
          id: true,
          businessName: true,
          ownerName: true,
          businessType: true,
          district: true,
          createdAt: true,
          user: { select: { isActive: true, is_approved: true, isPilotApproved: true } }
        }
      }),
      prisma.financialInstitution.findMany({
        select: { userId: true, institutionName: true, category: true, createdAt: true }
      }),
      prisma.saleTransaction.findMany({
        where: inPeriod(),
        select: { businessId: true, createdAt: true, totalAmount: true, paymentStatus: true }
      }),
      prisma.businessLedgerEntry.findMany({
        where: inPeriod(),
        select: { businessId: true, createdAt: true }
      }),
      prisma.inventoryTransaction.findMany({
        where: inPeriod(),
        select: { businessId: true, createdAt: true }
      }),
      prisma.product.findMany({ where: inPeriod(), select: { businessId: true, createdAt: true } }),
      prisma.project.findMany({ where: inPeriod(), select: { businessId: true, createdAt: true } }),
      prisma.financingApplication.findMany({
        where: inPeriod('submittedAt'),
        select: {
          id: true,
          businessId: true,
          status: true,
          requestedAmount: true,
          submittedAt: true,
          updatedAt: true,
          opportunity: { select: { id: true, title: true, category: true, institution: true, authorId: true } },
          business: { select: { businessName: true } }
        }
      }),
      prisma.opportunity.findMany({
        where: inPeriod(),
        select: {
          id: true,
          title: true,
          institution: true,
          category: true,
          status: true,
          views: true,
          saved: true,
          authorId: true,
          createdAt: true,
          _count: { select: { applications: true } }
        },
        orderBy: { createdAt: 'desc' }
      })
    ]);

    // ---------- SME usage ranking ----------
    const salesBy = countBy(sales, 'businessId');
    const ledgerBy = countBy(ledgerEntries, 'businessId');
    const intakesBy = countBy(stockIntakes, 'businessId');
    const productsBy = countBy(products, 'businessId');
    const projectsBy = countBy(projects, 'businessId');
    const applicationsBy = countBy(applications, 'businessId');

    const salesValueBy = new Map();
    for (const s of sales) {
      if (!s.businessId || s.paymentStatus === 'Cancelled') continue;
      salesValueBy.set(s.businessId, (salesValueBy.get(s.businessId) || 0) + (s.totalAmount || 0));
    }

    // Distinct days on which each business recorded something, and its latest record.
    const activeDaysBy = new Map();
    const lastActivityBy = new Map();
    const recordRows = [...sales, ...ledgerEntries, ...stockIntakes, ...products, ...projects];
    for (const row of [...recordRows, ...applications.map((a) => ({ businessId: a.businessId, createdAt: a.submittedAt }))]) {
      if (!row.businessId) continue;
      if (!activeDaysBy.has(row.businessId)) activeDaysBy.set(row.businessId, new Set());
      activeDaysBy.get(row.businessId).add(dayKey(row.createdAt));
      const prev = lastActivityBy.get(row.businessId);
      if (!prev || row.createdAt > prev) lastActivityBy.set(row.businessId, row.createdAt);
    }

    const smeRanking = businesses
      .map((b) => {
        const counts = {
          sales: salesBy.get(b.id) || 0,
          ledgerEntries: ledgerBy.get(b.id) || 0,
          stockIntakes: intakesBy.get(b.id) || 0,
          products: productsBy.get(b.id) || 0,
          projects: projectsBy.get(b.id) || 0,
          applications: applicationsBy.get(b.id) || 0,
          activeDays: activeDaysBy.get(b.id)?.size || 0
        };
        const score = Object.entries(SME_WEIGHTS).reduce((sum, [k, w]) => sum + counts[k] * w, 0);
        const totalRecords = counts.sales + counts.ledgerEntries + counts.stockIntakes + counts.products + counts.projects;
        return {
          businessId: b.id,
          businessName: b.businessName,
          ownerName: b.ownerName,
          businessType: b.businessType,
          district: b.district,
          isApproved: Boolean(b.user?.is_approved || b.user?.isPilotApproved),
          registeredAt: b.createdAt,
          ...counts,
          totalRecords,
          salesValue: Math.round(salesValueBy.get(b.id) || 0),
          lastActivityAt: lastActivityBy.get(b.id) || null,
          score,
          tier: smeTier(score, counts.activeDays, periodDays)
        };
      })
      .sort((a, b) => b.score - a.score || b.activeDays - a.activeDays || a.businessName.localeCompare(b.businessName))
      .map((row, i) => ({ rank: i + 1, ...row }));

    // ---------- Financial institution ranking ----------
    const fiByUser = new Map(institutions.map((fi) => [fi.userId, fi]));
    const fiStats = new Map(
      institutions.map((fi) => [
        fi.userId,
        {
          userId: fi.userId,
          institutionName: fi.institutionName,
          category: fi.category,
          opportunitiesPublished: 0,
          activeOpportunities: 0,
          opportunityViews: 0,
          applicationsReceived: 0,
          decided: 0,
          approved: 0,
          rejected: 0,
          pending: 0,
          amountRequested: 0,
          amountApproved: 0,
          decisionHoursTotal: 0
        }
      ])
    );

    for (const o of opportunities) {
      const stat = o.authorId && fiStats.get(o.authorId);
      if (!stat) continue;
      stat.opportunitiesPublished += 1;
      if (o.status === 'Active') stat.activeOpportunities += 1;
      stat.opportunityViews += o.views || 0;
    }

    for (const a of applications) {
      const stat = a.opportunity?.authorId && fiStats.get(a.opportunity.authorId);
      if (!stat) continue;
      stat.applicationsReceived += 1;
      stat.amountRequested += a.requestedAmount || 0;
      if (DECIDED.includes(a.status)) {
        stat.decided += 1;
        stat.decisionHoursTotal += Math.max(0, (new Date(a.updatedAt) - new Date(a.submittedAt)) / 3600000);
      } else {
        stat.pending += 1;
      }
      if (APPROVED.includes(a.status)) {
        stat.approved += 1;
        stat.amountApproved += a.requestedAmount || 0;
      }
      if (a.status === 'Rejected') stat.rejected += 1;
    }

    const fiRanking = [...fiStats.values()]
      .map((s) => {
        const approvalRate = s.decided ? s.approved / s.decided : 0;
        const responseRate = s.applicationsReceived ? s.decided / s.applicationsReceived : 0;
        const avgDecisionHours = s.decided ? s.decisionHoursTotal / s.decided : null;
        // Rewards publishing, reaching SMEs, deciding on applications and actually financing them.
        const score = Math.round(
          s.opportunitiesPublished * 10 +
            s.applicationsReceived * 4 +
            s.approved * 8 +
            responseRate * 30 +
            approvalRate * 20
        );
        const { decisionHoursTotal, ...rest } = s;
        return {
          ...rest,
          amountRequested: Math.round(s.amountRequested),
          amountApproved: Math.round(s.amountApproved),
          approvalRate: Math.round(approvalRate * 100),
          responseRate: Math.round(responseRate * 100),
          avgDecisionDays: avgDecisionHours === null ? null : Math.round((avgDecisionHours / 24) * 10) / 10,
          score
        };
      })
      .sort((a, b) => b.score - a.score || a.institutionName.localeCompare(b.institutionName))
      .map((row, i) => ({ rank: i + 1, ...row }));

    // ---------- Opportunities ----------
    const opportunitiesByCategory = {};
    for (const o of opportunities) {
      opportunitiesByCategory[o.category] = (opportunitiesByCategory[o.category] || 0) + 1;
    }
    const opportunityList = opportunities.map((o) => ({
      id: o.id,
      title: o.title,
      institution: fiByUser.get(o.authorId)?.institutionName || o.institution,
      category: o.category,
      status: o.status,
      views: o.views,
      saved: o.saved,
      applications: o._count.applications,
      createdAt: o.createdAt
    }));

    // ---------- Financing applications ----------
    const applicationsByStatus = {};
    let amountRequested = 0;
    let amountApproved = 0;
    for (const a of applications) {
      applicationsByStatus[a.status] = (applicationsByStatus[a.status] || 0) + 1;
      amountRequested += a.requestedAmount || 0;
      if (APPROVED.includes(a.status)) amountApproved += a.requestedAmount || 0;
    }
    const applicationList = [...applications]
      .sort((a, b) => b.submittedAt - a.submittedAt)
      .map((a) => ({
        id: a.id,
        businessName: a.business?.businessName || 'Business',
        opportunityTitle: a.opportunity?.title || 'Opportunity',
        category: a.opportunity?.category || null,
        institution: fiByUser.get(a.opportunity?.authorId)?.institutionName || a.opportunity?.institution || null,
        status: a.status,
        requestedAmount: a.requestedAmount || 0,
        submittedAt: a.submittedAt
      }));

    // ---------- Daily trend ----------
    const trendMap = new Map();
    const bump = (date, key) => {
      const k = dayKey(date);
      if (!trendMap.has(k)) trendMap.set(k, { date: k, records: 0, applications: 0, opportunities: 0 });
      trendMap.get(k)[key] += 1;
    };
    recordRows.forEach((r) => bump(r.createdAt, 'records'));
    applications.forEach((a) => bump(a.submittedAt, 'applications'));
    opportunities.forEach((o) => bump(o.createdAt, 'opportunities'));
    if (periodDays) {
      for (let i = 0; i < periodDays; i += 1) {
        const k = dayKey(Date.now() - i * 86400000);
        if (!trendMap.has(k)) trendMap.set(k, { date: k, records: 0, applications: 0, opportunities: 0 });
      }
    }
    const trend = [...trendMap.values()].sort((a, b) => a.date.localeCompare(b.date));

    // ---------- Overview ----------
    const roleCounts = Object.fromEntries(usersByRole.map((r) => [r.role, r._count._all]));
    const activeSmes = smeRanking.filter((s) => s.score > 0).length;

    return {
      period: { days: periodDays, since },
      overview: {
        totalSmes: roleCounts.BUSINESS || 0,
        totalInstitutions: roleCounts.FINANCIAL_INSTITUTION || 0,
        activeSmes,
        dormantSmes: businesses.length - activeSmes,
        recordsCreated: recordRows.length,
        salesRecorded: sales.length,
        opportunitiesCreated: opportunities.length,
        applicationsSubmitted: applications.length,
        amountRequested: Math.round(amountRequested),
        amountApproved: Math.round(amountApproved)
      },
      smeRanking,
      fiRanking,
      opportunities: { byCategory: opportunitiesByCategory, list: opportunityList },
      applications: { byStatus: applicationsByStatus, list: applicationList },
      trend,
      weights: SME_WEIGHTS
    };
  }
}

export default new AnalyticsService();
