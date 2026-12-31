/* MaterialsHub Documentation — shared header, sidebar, on-page TOC + layout injection */
(function () {
  // Public base URL for screenshots stored in the Supabase `documentation` bucket
  window.IMG_BASE =
    "https://bgbavxtjlbvgplozizxu.supabase.co/storage/v1/object/public/documentation/";

  var APP_URL = "https://app.materialshub.gr/";

  // Ordered table of contents. Items may have `children` (sub-pages).
  var GROUPS = [
    { title: "Overview", items: [
      { file: "index.html", title: "Introduction", icon: "📘" },
      { file: "getting-started.html", title: "Getting Started", icon: "🚀" },
      {file: "training.html", title: "Training", icon: "🎬", children: [{file: "training-first-steps.html", title: "First Steps", children: [{file: "video-first-steps.html", title: "Find your way around"}, {file: "video-company-setup.html", title: "Set up your business details"}, {file: "video-invite-team.html", title: "Invite a teammate"}]}, {file: "training-account-setup.html", title: "Account & Setup", children: [{file: "video-profile.html", title: "Set up your profile"}, {file: "video-connections.html", title: "Connect your own accounts"}, {file: "video-modules.html", title: "Add what you need"}, {file: "video-credits.html", title: "Understand credits"}, {file: "video-bookings.html", title: "Let customers book you"}, {file: "video-knowledge-base.html", title: "Find a guide for a material"}, {file: "video-team-docs.html", title: "Write down how you work"}]}, {file: "training-customers-sales.html", title: "Customers & Sales", children: [{file: "video-leads.html", title: "Turn an enquiry into a customer"}, {file: "video-add-customer.html", title: "Add a customer"}, {file: "video-pipeline.html", title: "Follow a sale in the pipeline"}, {file: "video-find-products.html", title: "Find a product"}, {file: "video-moodboard.html", title: "Make a moodboard for a customer"}, {file: "video-quote-requests.html", title: "Answer a request for a quote"}, {file: "video-create-quote.html", title: "Create a quote"}, {file: "video-send-quote.html", title: "Send a quote and record the answer"}, {file: "video-create-order.html", title: "Create an order"}, {file: "video-warranties.html", title: "Follow what you installed"}]}, {file: "training-inbox-marketing.html", title: "Inbox & Marketing", children: [{file: "video-inbox.html", title: "Answer every message in one place"}, {file: "video-inbox-rules.html", title: "Let a rule sort your email"}, {file: "video-email-campaigns.html", title: "Email many customers at once"}, {file: "video-social-posts.html", title: "Publish on social media"}, {file: "video-creative-studio.html", title: "Turn one description into a campaign"}, {file: "video-google-ads.html", title: "Run your ads on Google, Facebook and Instagram"}, {file: "video-price-monitoring.html", title: "See what other shops charge"}, {file: "video-mention-monitoring.html", title: "See where your business is mentioned"}]}, {file: "training-invoicing-money.html", title: "Invoicing & Getting Paid", children: [{file: "video-money-overview.html", title: "See where your money stands"}, {file: "video-create-invoice.html", title: "Issue an invoice"}, {file: "video-receipts.html", title: "Give a receipt to a private customer"}, {file: "video-credit-note.html", title: "Correct an invoice with a credit note"}, {file: "video-delivery-note.html", title: "Issue a delivery note"}, {file: "video-time-billing.html", title: "Turn your hours into an invoice"}, {file: "video-receivables.html", title: "See who owes you"}, {file: "video-follow-ups.html", title: "Chase the quotes nobody answered"}, {file: "video-customer-statement.html", title: "Open a customer statement"}, {file: "video-card-payments.html", title: "Take card payments"}, {file: "video-bank-feed.html", title: "Match your bank movements"}]}, {file: "training-expenses-suppliers.html", title: "Expenses & Suppliers", children: [{file: "video-payables.html", title: "See what you owe suppliers"}, {file: "video-plan-payments.html", title: "Plan the payments ahead"}, {file: "video-expenses.html", title: "Bring in your supplier invoices"}, {file: "video-expense-cards.html", title: "Pay back what your team spent"}, {file: "video-travel.html", title: "Organise a business trip"}, {file: "video-cheques.html", title: "Record a cheque"}, {file: "video-company-assets.html", title: "Keep track of what the company owns"}, {file: "video-sourcing.html", title: "Follow goods from supplier to customer"}, {file: "video-supplier-portal.html", title: "Answer orders as a supplier"}]}, {file: "training-tax-reports.html", title: "Tax, Prices & Reports", children: [{file: "video-mydata.html", title: "Send an invoice to myDATA"}, {file: "video-vat-return.html", title: "Check your VAT before filing"}, {file: "video-mydata-book.html", title: "Compare your books with AADE"}, {file: "video-reports.html", title: "Make a report for you or your accountant"}, {file: "video-pricing.html", title: "Decide how your prices are made"}, {file: "video-finance-rules.html", title: "Set the rules for every document"}, {file: "video-ai-assessment.html", title: "Get a check-up of your finances"}]}, {file: "training-projects.html", title: "Projects & Contracts", children: [{file: "video-new-project.html", title: "Start a project"}, {file: "video-project-tasks.html", title: "Plan the tasks of a project"}, {file: "video-rooms.html", title: "Split a project into rooms"}, {file: "video-project-estimate.html", title: "Turn an estimate into a quote"}, {file: "video-blueprints.html", title: "Reuse an estimate"}, {file: "video-client-view.html", title: "Present the design to your client"}, {file: "video-contracts.html", title: "Send a contract for signature"}, {file: "video-templates.html", title: "Start from a template"}]}, {file: "training-construction.html", title: "Construction", children: [{file: "video-drawings.html", title: "Keep drawings under control"}, {file: "video-programme.html", title: "See the project as a timeline"}, {file: "video-site.html", title: "Work from the site"}, {file: "video-project-requests.html", title: "Keep project questions in one place"}, {file: "video-tenders.html", title: "Get prices from subcontractors"}, {file: "video-variations.html", title: "Record a change the client asked for"}]}, {file: "training-warehouse-till.html", title: "Warehouse & Till", children: [{file: "video-warehouse.html", title: "Read the warehouse at a glance"}, {file: "video-receive-goods.html", title: "Receive goods from a supplier"}, {file: "video-resupply.html", title: "Know what to reorder"}, {file: "video-point-of-sale.html", title: "Sell at the till"}]}, {file: "training-selling-online.html", title: "Selling Online", children: [{file: "video-online-store.html", title: "Open an online store"}, {file: "video-store-customer.html", title: "See the store as your customer does"}, {file: "video-sales-channels.html", title: "Bring in marketplace orders"}, {file: "video-marketplace.html", title: "Buy and sell surplus stock"}, {file: "video-catalogs.html", title: "Make your own catalogue"}, {file: "video-showroom-scenes.html", title: "Let visitors try your products"}, {file: "video-customer-account.html", title: "See what your customer sees"}, {file: "video-search-insights.html", title: "See what customers look for"}]}, {file: "training-design-3d.html", title: "Design & 3D", children: [{file: "video-surface-visualizer.html", title: "Try a material in a room"}, {file: "video-3d-rooms.html", title: "Walk through a room in 3D"}, {file: "video-image-studio.html", title: "Change a photo of a room"}, {file: "video-kitchen-cost.html", title: "Price a kitchen in minutes"}, {file: "video-recognition.html", title: "Find out what a material is"}]}, {file: "training-people.html", title: "People", children: [{file: "video-recruitment.html", title: "Hire someone"}, {file: "video-add-employee.html", title: "Add an employee"}, {file: "video-attendance.html", title: "Follow who is at work"}, {file: "video-time-off.html", title: "Handle time off"}, {file: "video-payroll.html", title: "Run the monthly payroll"}, {file: "video-ergani.html", title: "File with ERGANI"}, {file: "video-hr-papers.html", title: "Match the payroll papers"}, {file: "video-my-hr.html", title: "See your own work record"}]}, {file: "training-real-estate.html", title: "Real Estate", children: [{file: "video-property-listing.html", title: "List a property"}, {file: "video-property-leads.html", title: "Follow interested buyers"}, {file: "video-property-sales.html", title: "Close a property sale"}, {file: "video-lettings.html", title: "Manage rented properties"}, {file: "video-investments.html", title: "Check if a property pays off"}, {file: "video-portal-feed.html", title: "Send your listings to other sites"}]}, {file: "training-assistant-website.html", title: "Assistant & Website", children: [{file: "video-ask-jarvis.html", title: "Ask JARVIS"}, {file: "video-automations.html", title: "Set up an automation"}, {file: "video-website.html", title: "See how your website is doing"}, {file: "video-seo-articles.html", title: "Write articles that bring visitors"}, {file: "video-ai-citations.html", title: "See if ChatGPT mentions you"}]}]},
      { file: "roles-and-access.html", title: "Roles & Access", icon: "🔑" },
    ]},
    { title: "Core", items: [
      { file: "dashboard.html", title: "Dashboard", icon: "🏠" },
      { file: "search.html", title: "Search", icon: "🔍" },
      { file: "agent-hub.html", title: "Agent Hub", icon: "🤖", children: [
        { file: "agent-agents.html", title: "AI Agents" },
        { file: "agent-tools.html", title: "Tools & Capabilities" },
        { file: "background-agents.html", title: "Work That Runs by Itself" },
      ]},
      { file: "knowledge-base.html", title: "Knowledge Base", icon: "📚" },
      { file: "ai-assessment.html", title: "AI Assessment", icon: "📈" },
    ]},
    { title: "Workspace", items: [
      { file: "moodboards.html", title: "MoodBoards", icon: "🎨", children: [
        { file: "moodboards-board.html", title: "Building a board" },
        { file: "moodboards-sheets.html", title: "Presentation sheets" },
      ]},
      { file: "3d-rooms.html", title: "3D Rooms", icon: "🏠", children: [
        { file: "3d-technical.html", title: "How it works (technical)" },
      ]},
      { file: "image-studio.html", title: "Image Studio", icon: "🖼️" },
      { file: "showroom-scenes.html", title: "Showroom Scenes", icon: "🛋️" },
      { file: "presentation-catalogs.html", title: "Presentation Catalogs", icon: "📖" },
      { file: "product-3d.html", title: "Product 3D Models", icon: "🧊" },
      { file: "projects.html", title: "Projects", icon: "📁", children: [
        { file: "projects-overview.html", title: "Overview, money, visits & team" },
        { file: "projects-tasks.html", title: "Tasks, board & My tasks" },
        { file: "projects-plan.html", title: "Estimate" },
        { file: "projects-technical-plans.html", title: "Technical Plans" },
        { file: "projects-blueprints.html", title: "Blueprint Library" },
        { file: "projects-rooms.html", title: "Rooms" },
        { file: "projects-client-view.html", title: "Client View" },
        { file: "projects-tabs.html", title: "Kinds, stages & sections" },
        { file: "kitchen-design.html", title: "Kitchen Design" },
        { file: "installation-guides.html", title: "Installation Guides" },
      ]},
      { file: "quotes.html", title: "Quotes & Requests", icon: "🧾", children: [
        { file: "quotes-how-it-works.html", title: "How it works: from quote to order" },
        { file: "quotes-build.html", title: "Build & send a quote" },
        { file: "quotes-requests.html", title: "Requests" },
      ]},
      { file: "crm.html", title: "CRM", icon: "👥", children: [
        { file: "crm-users.html", title: "Users" },
        { file: "crm-leads.html", title: "Leads" },
        { file: "crm-contacts.html", title: "Contacts" },
        { file: "crm-companies.html", title: "Companies" },
        { file: "crm-deals.html", title: "Deals & Pipeline" },
        { file: "crm-installed-base.html", title: "Warranties & Service" },
        { file: "crm-categories.html", title: "Categories" },
        { file: "crm-custom-fields.html", title: "Custom Fields" },
      ]},
      { file: "finance.html", title: "Finance & Invoicing", icon: "💶", children: [
        { file: "finance-how-money-moves.html", title: "How it works: from document to payment" },
        { file: "finance-receivables-payables.html", title: "Receivables & Payables", children: [
          { file: "finance-rp-receivables.html", title: "Receivables" },
          { file: "finance-rp-payables.html", title: "Payables" },
          { file: "finance-rp-payments.html", title: "Payments" },
          { file: "finance-rp-cheques.html", title: "Cheques" },
          { file: "finance-rp-followups.html", title: "Follow-ups" },
        ]},
        { file: "finance-documents.html", title: "Documents", children: [
          { file: "finance-document-lifecycle.html", title: "How it works: from quote to invoice to myDATA" },
          { file: "finance-doc-orders.html", title: "Orders" },
          { file: "finance-doc-invoices.html", title: "Invoices" },
          { file: "finance-doc-receipts.html", title: "Receipts" },
          { file: "finance-doc-credit-notes.html", title: "Credit notes" },
          { file: "finance-doc-expenses.html", title: "Expenses" },
          { file: "finance-doc-delivery-notes.html", title: "Delivery notes" },
          { file: "finance-doc-received-documents.html", title: "Received supplier documents" },
        ]},
        { file: "finance-einvoicing.html", title: "Greek e-invoicing" },
        { file: "finance-mydata-book.html", title: "myDATA Book (ΑΑΔΕ)" },
        { file: "finance-operations.html", title: "Operations & Reports", children: [
          { file: "finance-op-dispatch.html", title: "Dispatch board" },
          { file: "finance-op-warehouse.html", title: "Warehouse" },
          { file: "finance-op-customers-suppliers.html", title: "Customers & Suppliers" },
          { file: "finance-op-planning.html", title: "Planning" },
          { file: "finance-op-time-billing.html", title: "Time & billing" },
          { file: "finance-op-reports.html", title: "Reports" },
          { file: "finance-op-vat-return.html", title: "VAT Return" },
          { file: "finance-op-marketplace.html", title: "Marketplace" },
          { file: "finance-op-expense-cards.html", title: "Expense cards" },
          { file: "finance-travel.html", title: "Travel" },
          { file: "finance-supplier-portal.html", title: "Supplier Portal" },
          { file: "finance-sourcing.html", title: "Sourcing" },
        ]},
        { file: "finance-settings.html", title: "Settings", children: [
          { file: "finance-settings-general.html", title: "General" },
          { file: "finance-settings-business-identity.html", title: "Business Identity" },
          { file: "finance-settings-documents.html", title: "Documents" },
          { file: "finance-settings-einvoicing.html", title: "e-Invoicing" },
          { file: "finance-settings-pricing.html", title: "Pricing" },
          { file: "finance-settings-categories.html", title: "Categories" },
          { file: "finance-settings-services.html", title: "Services" },
          { file: "finance-settings-team.html", title: "Team" },
          { file: "finance-settings-online-store.html", title: "Store" },
          { file: "finance-settings-accounts-payments.html", title: "Accounts" },
          { file: "finance-settings-statement-pdf.html", title: "Statements" },
          { file: "finance-settings-finance-digest.html", title: "Finance Digest" },
          { file: "finance-settings-payments.html", title: "Payment Providers" },
          { file: "finance-compliance.html", title: "Compliance (CBAM · EPR · ΨΔΑ)" },
        ]},
      ]},
      { file: "sales-channels.html", title: "Sales Channels", icon: "🛒" },
      { file: "pos.html", title: "Point of Sale", icon: "🧮" },
      { file: "client-portal.html", title: "Client Portal", icon: "🪪" },
      { file: "customer-account.html", title: "Customer Account", icon: "🙋" },
      { file: "inbox.html", title: "Inbox", icon: "✉️" },
    ]},
    { title: "Construction", items: [
      { file: "construction.html", title: "Overview", icon: "🏗️", children: [
        { file: "construction-commercial.html", title: "Commercial & cost control" },
        { file: "construction-tenders.html", title: "Tenders & subcontracts" },
        { file: "construction-programme.html", title: "Programme & baseline" },
        { file: "construction-drawings.html", title: "Drawings & markup" },
        { file: "construction-requests.html", title: "RFIs & submittals" },
        { file: "construction-site.html", title: "Site: diary, inspections & snags" },
      ]},
    ]},
    { title: "Network & Tools", items: [
      { file: "discover.html", title: "Discover & Network", icon: "🌐", children: [
        { file: "discover-profiles.html", title: "Profiles" },
        { file: "discover-products.html", title: "Products" },
        { file: "discover-marketplace.html", title: "Marketplace" },
        { file: "discover-network.html", title: "Network" },
      ]},
      { file: "market-trends.html", title: "Market Trends", icon: "📊" },
      { file: "tools.html", title: "Tools", icon: "🛠️", children: [
        { file: "recognition.html", title: "Material Recognition" },
        { file: "compare.html", title: "Material Compare" },
      ]},
    ]},
    { title: "Business Apps", items: [
      { file: "apps.html", title: "Apps & Modules", icon: "🧩" },
      { file: "templates.html", title: "Templates", icon: "🗂️" },
      { file: "hr.html", title: "HR", icon: "👥", children: [
        { file: "hr-employees.html", title: "Employees & org" },
        { file: "hr-attendance.html", title: "Attendance & clock-in" },
        { file: "hr-timeoff.html", title: "Time-off & absences" },
        { file: "hr-payroll.html", title: "Payroll & payslips" },
        { file: "hr-recruitment.html", title: "Recruiting & onboarding" },
        { file: "hr-documents.html", title: "Documents (AI OCR)" },
        { file: "hr-ergani.html", title: "Ergani filing (BYOK)" },
        { file: "hr-self-service.html", title: "My HR" },
      ]},
      { file: "real-estate.html", title: "Real Estate", icon: "🏢", children: [
        { file: "real-estate-listings.html", title: "Listings & workbench" },
        { file: "real-estate-leads.html", title: "Leads & matching" },
        { file: "real-estate-sales.html", title: "Viewings, offers & sales" },
        { file: "real-estate-lettings.html", title: "Property Management" },
        { file: "real-estate-investments.html", title: "Investments" },
        { file: "real-estate-syndication.html", title: "Portal syndication" },
      ]},
      { file: "stock.html", title: "Warehouse", icon: "📦" },
      { file: "company-assets.html", title: "Company Assets", icon: "🚗" },
      { file: "contracts.html", title: "Contracts & e-Signature", icon: "✍️" },
      { file: "email-marketing.html", title: "Email Marketing (BYOK)", icon: "📣" },
      { file: "social-publishing.html", title: "Writing & Publishing Posts", icon: "📝", children: [
        { file: "social-research.html", title: "Social Research" },
      ]},
      { file: "creative-studio.html", title: "Creative Studio", icon: "🎬" },
      { file: "signals.html", title: "Signals", icon: "📡" },
      { file: "price-monitoring.html", title: "Price Monitoring", icon: "🏷️" },
      { file: "mention-monitoring.html", title: "Mention Monitoring", icon: "🗣️" },
      { file: "job-research.html", title: "Job Research", icon: "🧭" },
      { file: "page-monitoring.html", title: "Page Monitoring", icon: "👁️" },
      { file: "seo.html", title: "SEO & Content", icon: "📈", children: [
        { file: "seo-websites.html", title: "Connected Websites & GSC" },
        { file: "seo-website-analytics.html", title: "Website Analytics (GA4)" },
        { file: "seo-ai-citations.html", title: "AI Citations" },
        { file: "seo-toolkit.html", title: "The SEO Toolkit (Edith)" },
        { file: "seo-articles.html", title: "SEO Article Writer" },
        { file: "google-ads.html", title: "Ads" },
      ]},
      { file: "flows.html", title: "Automations", icon: "🔀" },
      { file: "team-docs.html", title: "Team Docs", icon: "📓" },
    ]},
    { title: "Payment Providers", items: [
      { file: "payments.html", title: "Overview", icon: "💳" },
      { file: "payments-stripe.html", title: "Stripe", icon: "💠" },
      { file: "payments-viva.html", title: "Viva.com", icon: "🏧" },
      { file: "banking.html", title: "Revolut", icon: "🏦", children: [
        { file: "banking-reconciliation.html", title: "Bank feed & reconciliation" },
        { file: "banking-money-out.html", title: "Money-out & payouts" },
        { file: "banking-cards.html", title: "Team cards & expenses" },
      ]},
    ]},
    { title: "API", items: [
      { file: "api.html", title: "API overview", icon: "🔌", children: [
        { file: "api-mivaa.html", title: "MIVAA API" },
        { file: "api-supabase.html", title: "Supabase API" },
        { file: "api-jobs.html", title: "Public Jobs API" },
        { file: "api-embed.html", title: "Website Embed" },
      ]},
    ]},
    { title: "Account", items: [
      { file: "account.html", title: "Account & Billing", icon: "⚙️", children: [
        { file: "account-profile.html", title: "Profile" },
        { file: "account-ambassador.html", title: "Ambassador" },
        { file: "account-schedule.html", title: "Schedule" },
        { file: "account-appointments-reviews.html", title: "Reviews" },
        { file: "account-subscription.html", title: "Subscription & API keys" },
        { file: "account-credits.html", title: "Credits" },
        { file: "account-billing.html", title: "Billing" },
        { file: "account-keys.html", title: "Keys & Connections" },
        { file: "account-webhooks.html", title: "Webhooks" },
        { file: "account-modules.html", title: "Modules" },
        { file: "account-social.html", title: "Social Accounts" },
      ]},
      { file: "sales.html", title: "Sales Portal", icon: "💼" },
    ]},
    { title: "Reference", items: [
      { file: "public-pages.html", title: "Public & Shared Pages", icon: "🔗" },
    ]},
  ];

  function currentFile() {
    var p = location.pathname.split("/").pop();
    if (!p || p === "documentation") return "index.html";
    return /\.html$/.test(p) ? p : p + ".html";
  }
  function flat() {
    var out = [];
    GROUPS.forEach(function (g) {
      g.items.forEach(function (it) {
        out.push(it);
        if (it.children) it.children.forEach(function (c) {
          out.push(c);
          if (c.children) c.children.forEach(function (gc) { out.push(gc); });
        });
      });
    });
    return out;
  }
  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

  function buildHeader() {
    var el = document.createElement("header");
    el.className = "docheader";
    el.innerHTML =
      '<button class="menu-btn" id="menuBtn" aria-label="Menu">☰</button>' +
      '<a class="hbrand" href="index.html">' +
        '<img class="logo-img" src="assets/mh-logo.png" alt="MaterialsHub">' +
        '<span class="divider"></span>' +
        '<span class="t-sub">Documentation</span>' +
      "</a>" +
      '<span class="spacer"></span>' +
      '<a class="hlink" href="' + APP_URL + 'changelog" target="_blank" rel="noopener">What’s new ↗</a>' +
      '<a class="hlink" href="' + APP_URL + '" target="_blank" rel="noopener">Open app ↗</a>';
    return el;
  }

  function buildSidebar(cur) {
    var aside = document.createElement("aside");
    aside.className = "sidebar";
    aside.id = "sidebar";
    var html = "";
    GROUPS.forEach(function (g) {
      html += '<div class="nav-group"><h4>' + g.title + '</h4><nav class="nav">';
      g.items.forEach(function (it) {
        var childActive = it.children && it.children.some(function (c) { return c.file === cur; });
        var cls = (it.file === cur ? "active" : "") + (childActive ? " parent-active" : "");
        html +=
          '<a class="' + cls.trim() + '" href="' + it.file + '">' +
          '<span class="ic">' + it.icon + "</span>" + it.title + "</a>";
        if (it.children) {
          html += '<div class="subnav">';
          it.children.forEach(function (c) {
            var gcActive = c.children && c.children.some(function (gc) { return gc.file === cur; });
            html += '<a class="' + ((c.file === cur ? "active" : "") + (gcActive ? " parent-active" : "")).trim() + '" href="' + c.file + '">' + c.title + "</a>";
            // Render grandchildren only when in that sub-area, to keep the sidebar tidy
            if (c.children && (c.file === cur || gcActive)) {
              html += '<div class="subnav subnav-deep">';
              c.children.forEach(function (gc) {
                html += '<a class="' + (gc.file === cur ? "active" : "") + '" href="' + gc.file + '">' + gc.title + "</a>";
              });
              html += "</div>";
            }
          });
          html += "</div>";
        }
      });
      html += "</nav></div>";
    });
    aside.innerHTML = html;
    return aside;
  }

  function buildTOC(content) {
    var toc = document.createElement("aside");
    toc.className = "toc";
    var hs = content.querySelectorAll("h2");
    if (hs.length < 2) return toc;
    var html = "<h5>On this page</h5>";
    hs.forEach(function (h, i) {
      if (!h.id) {
        h.id = (h.textContent || "section-" + i).toLowerCase()
          .replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-") || "section-" + i;
      }
      html += '<a href="#' + h.id + '" data-tref="' + h.id + '">' + esc(h.textContent) + "</a>";
    });
    toc.innerHTML = html;
    return toc;
  }

  function buildPager(cur) {
    var list = flat();
    var i = list.findIndex(function (x) { return x.file === cur; });
    if (i < 0) return null;
    var prev = i > 0 ? list[i - 1] : null;
    var next = i < list.length - 1 ? list[i + 1] : null;
    var wrap = document.createElement("div");
    wrap.className = "pager";
    var h = "";
    if (prev) h += '<a href="' + prev.file + '"><span class="lbl">← Previous</span><span class="ttl">' + prev.title + "</span></a>";
    if (next) h += '<a class="next" href="' + next.file + '"><span class="lbl">Next →</span><span class="ttl">' + next.title + "</span></a>";
    wrap.innerHTML = h;
    return wrap;
  }

  document.addEventListener("DOMContentLoaded", function () {
    var cur = currentFile();
    var content = document.querySelector(".content");
    if (!content) return;

    document.body.insertBefore(buildHeader(), document.body.firstChild);

    var layout = document.createElement("div");
    layout.className = "layout";
    content.parentNode.insertBefore(layout, content);

    var sidebar = buildSidebar(cur);
    var toc = buildTOC(content);

    var pager = buildPager(cur);
    if (pager) content.appendChild(pager);
    var foot = document.createElement("div");
    foot.className = "docfoot";
    foot.innerHTML =
      '<div class="docfoot-api">API reference: ' +
        '<a href="api-mivaa.html">MIVAA API</a> · ' +
        '<a href="api-supabase.html">Supabase API</a>' +
      "</div>" +
      '<div class="docfoot-tag">MaterialsHub — User Documentation · Pictures and videos show the live application with sample data.</div>';
    content.appendChild(foot);

    layout.appendChild(sidebar);
    layout.appendChild(content);
    layout.appendChild(toc);

    // Mobile drawer
    var scrim = document.createElement("div");
    scrim.className = "scrim";
    document.body.appendChild(scrim);
    var menuBtn = document.getElementById("menuBtn");
    function closeNav() { sidebar.classList.remove("open"); scrim.classList.remove("show"); }
    if (menuBtn) menuBtn.onclick = function () {
      sidebar.classList.toggle("open"); scrim.classList.toggle("show");
    };
    scrim.onclick = closeNav;
    sidebar.addEventListener("click", function (e) { if (e.target.closest("a")) closeNav(); });

    // Keep the active sidebar item in view
    var act = sidebar.querySelector("a.active");
    if (act && act.scrollIntoView) act.scrollIntoView({ block: "center" });

    // TOC scroll-spy
    var tlinks = toc.querySelectorAll("a[data-tref]");
    if (tlinks.length) {
      var map = {};
      tlinks.forEach(function (a) { map[a.getAttribute("data-tref")] = a; });
      var obs = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) {
            tlinks.forEach(function (a) { a.classList.remove("active"); });
            var a = map[en.target.id];
            if (a) a.classList.add("active");
          }
        });
      }, { rootMargin: "-80px 0px -70% 0px", threshold: 0 });
      content.querySelectorAll("h2[id]").forEach(function (h) { obs.observe(h); });
    }
  });
})();
