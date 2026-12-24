/* KTU B.Tech CSE 2024 scheme (S1-S8): course code, title, L-T-P-R and credits.
   Transcribed from the 2024 scheme curriculum tables. Check against the latest KTU syllabus before use. */
window.KTU2024 = (function () {
  const C = (sem, code, name, L, T, P, R, cr, group) => ({ sem, code, name, L, T, P, R, credits: cr, group: group || '' });
  const list = [
    C(1, 'GAMAT101', 'Mathematics for Information Science - 1', 3, 0, 0, 0, 3),
    C(1, 'GAPHT121', 'Physics for Information Science', 3, 0, 2, 0, 4),
    C(1, 'GXCYT122', 'Chemistry for Information Science', 3, 0, 2, 0, 4),
    C(1, 'GMEST103', 'Engineering Graphics and Computer Aided Drawing', 2, 0, 2, 0, 3),
    C(1, 'GXEST104', 'Introduction to Electrical and Electronics Engineering', 4, 0, 0, 0, 4),
    C(1, 'UCEST105', 'Algorithmic Thinking with Python', 3, 0, 2, 0, 4),
    C(1, 'GXESL106', 'Basic Electrical and Electronics Engineering Workshop', 0, 0, 2, 0, 1),
    C(1, 'UCHWT127', 'Health and Wellness', 1, 0, 1, 0, 1),
    C(1, 'UCHUT128', 'Life Skills and Professional Communication', 2, 0, 1, 0, 1),
    C(2, 'GAMAT201', 'Mathematics for Information Science - 2', 3, 0, 0, 0, 3),
    C(2, 'GAPHT121', 'Physics for Information Science', 3, 0, 2, 0, 4),
    C(2, 'GXCYT122', 'Chemistry for Information Science', 3, 0, 2, 0, 4),
    C(2, 'GXEST203', 'Foundations of Computing: From Hardware Essentials to Web Design', 3, 0, 0, 0, 3),
    C(2, 'GXEST204', 'Programming in C', 3, 0, 2, 0, 4),
    C(2, 'PCCST205', 'Discrete Mathematics', 3, 1, 0, 0, 4),
    C(2, 'UCEST206', 'Engineering Entrepreneurship and IPR', 3, 0, 0, 0, 3),
    C(2, 'UCHWT127', 'Health and Wellness', 1, 0, 1, 0, 1),
    C(2, 'UCHUT128', 'Life Skills and Professional Communication', 2, 0, 1, 0, 1),
    C(2, 'GXESL208', 'IT Workshop', 0, 0, 2, 0, 1),
    C(3, 'GAMAT301', 'Mathematics for Information Science - 3', 3, 0, 0, 0, 3),
    C(3, 'PCCST302', 'Theory of Computation', 3, 1, 0, 0, 4),
    C(3, 'PCCST303', 'Data Structures and Algorithms', 3, 1, 0, 0, 4),
    C(3, 'PBCST304', 'Object Oriented Programming', 3, 0, 0, 1, 4),
    C(3, 'GAEST305', 'Digital Electronics and Logic Design', 3, 1, 0, 0, 4),
    C(3, 'UCHUT346', 'Economics for Engineers', 2, 0, 0, 0, 2),
    C(3, 'UCHUT347', 'Engineering Ethics and Sustainable Development', 2, 0, 0, 0, 2),
    C(3, 'PCCSL307', 'Data Structures Lab', 0, 0, 3, 0, 2),
    C(3, 'PCCSL308', 'Digital Lab', 0, 0, 3, 0, 2),
    C(4, 'GAMAT401', 'Mathematics for Computer and Information Science - 4', 3, 0, 0, 0, 3),
    C(4, 'PCCST402', 'Database Management Systems', 3, 1, 0, 0, 4),
    C(4, 'PCCST403', 'Operating Systems', 3, 1, 0, 0, 4),
    C(4, 'PBCST404', 'Computer Organization and Architecture', 3, 0, 0, 1, 4),
    C(4, 'UCHUT346', 'Economics for Engineers', 2, 0, 0, 0, 2),
    C(4, 'UCHUT347', 'Engineering Ethics and Sustainable Development', 2, 0, 0, 0, 2),
    C(4, 'PCCSL407', 'Operating Systems Lab', 0, 0, 3, 0, 2),
    C(4, 'PCCSL408', 'DBMS Lab', 0, 0, 3, 0, 2),
    C(5, 'PCCST501', 'Computer Networks', 3, 1, 0, 0, 4),
    C(5, 'PCCST502', 'Design and Analysis of Algorithms', 3, 1, 0, 0, 4),
    C(5, 'PCCST503', 'Machine Learning', 3, 0, 0, 0, 3),
    C(5, 'PBCST504', 'Microcontrollers', 3, 0, 0, 1, 4),
    C(5, 'PCCSL507', 'Networks Lab', 0, 0, 3, 0, 2),
    C(5, 'PCCSL508', 'Machine Learning Lab', 0, 0, 3, 0, 2),
    C(6, 'PCCST601', 'Compiler Design', 3, 1, 0, 0, 4),
    C(6, 'PCCST602', 'Advanced Computing Systems', 3, 0, 0, 0, 3),
    C(6, 'PBCST604', 'Fundamentals of Cyber Security', 3, 0, 0, 1, 4),
    C(6, 'GAEST605', 'Design Thinking and Product Development', 2, 0, 0, 0, 2),
    C(6, 'PCCSL607', 'Systems Lab', 0, 0, 3, 0, 2),
    C(6, 'PCCSP608', 'Mini Project: Socially Relevant Project', 0, 0, 0, 3, 2),
    C(7, 'PCCSS705', 'Seminar', 0, 0, 3, 0, 3),
    C(7, 'PCCSP706', 'Major Project', 0, 0, 0, 8, 4),
    C(7, 'UEHUT704', 'HMC Elective (Slot I)', 2, 0, 0, 0, 2),
    C(8, 'UEHUT803', 'Organizational Behavior and Business Communication', 2, 0, 0, 0, 1),
    C(8, 'PCCSP806', 'Major Project', 0, 0, 0, 8, 4)
  ];
  const PE = {
    'PE-1 (S4)': [4, [['PECST411', 'Software Engineering'], ['PECST412', 'Pattern Recognition'], ['PECST413', 'Functional Programming'], ['PECST414', 'Coding Theory'], ['PECST416', 'Signals and Systems'], ['PECST417', 'Soft Computing'], ['PECST418', 'Computational Geometry'], ['PECST419', 'Cyber Ethics, Privacy and Legal Issues'], ['PECST415', 'VLSI Design'], ['PECST495', 'Advanced Data Structures']]],
    'PE-2 (S5)': [5, [['PECST521', 'Software Project Management'], ['PECST522', 'Artificial Intelligence'], ['PECST523', 'Data Analytics'], ['PECST524', 'Data Compression'], ['PECST526', 'Digital Signal Processing'], ['PECST527', 'Computer Graphics and Multimedia'], ['PECST528', 'Advanced Computer Architectures'], ['PECST525', 'Data Mining'], ['PECST595', 'Advanced Graph Algorithms']]],
    'PE-3 (S6)': [6, [['PECST631', 'Software Testing'], ['PECST632', 'Deep Learning'], ['PECST633', 'Wireless and Mobile Computing'], ['PECST634', 'Advanced Database Systems'], ['PECST636', 'Digital Image Processing'], ['PECST637', 'Fundamentals of Cryptography'], ['PECST638', 'Quantum Computing'], ['PECST639', 'Randomized Algorithms'], ['PECST635', 'Cloud Computing'], ['PECST695', 'Mobile Application Development']]],
    'PE-4 (S7)': [7, [['PECST741', 'Formal Methods in Software Engineering'], ['PECST742', 'Web Programming'], ['PECST743', 'Bioinformatics'], ['PECST744', 'Information Security'], ['PECST746', 'Embedded Systems'], ['PECST747', 'Blockchain and Cryptocurrencies'], ['PECST748', 'Realtime Systems'], ['PECST749', 'Approximation Algorithms'], ['PECST745', 'Computer Vision'], ['PECST795', 'Topics in Theoretical Computer Science']]],
    'PE-5 (S7)': [7, [['PECST751', 'Advanced Computer Networks'], ['PECST752', 'Responsible Artificial Intelligence'], ['PECST753', 'Fuzzy Systems'], ['PECST754', 'Digital Forensics'], ['PECST756', 'Game Theory and Mechanism Design'], ['PECST757', 'High Performance Computing'], ['PECST758', 'Programming Languages'], ['PECST759', 'Parallel Algorithms'], ['PECST755', 'Internet of Things'], ['PECST785', 'Algorithms for Data Science']]],
    'PE-6 (S8)': [8, [['PECST861', 'Software Architectures'], ['PECST862', 'Natural Language Processing'], ['PECST863', 'Topics in Security'], ['PECST864', 'Computational Complexity'], ['PECST866', 'Speech and Audio Processing'], ['PECST867', 'Storage Systems'], ['PECST868', 'Prompt Engineering'], ['PECST869', 'Computational Number Theory'], ['PECST865', 'Next Generation Interaction Design']]],
    'OE-1 (S6)': [6, [['OECST611', 'Data Structures'], ['OECST612', 'Data Communication'], ['OECST613', 'Foundations of Cryptography'], ['OECST614', 'Machine Learning for Engineers'], ['OECST615', 'Object Oriented Programming']]],
    'OE-2 (S7)': [7, [['OECST721', 'Cyber Security'], ['OECST722', 'Cloud Computing'], ['OECST723', 'Software Engineering'], ['OECST724', 'Computer Networks'], ['OECST725', 'Mobile Application Development']]],
    'OE-3 (S8)': [8, [['OECST831', 'Introduction to Algorithms'], ['OECST832', 'Web Programming'], ['OECST833', 'Software Testing'], ['OECST834', 'Internet of Things'], ['OECST835', 'Computer Graphics']]]
  };
  Object.keys(PE).forEach(g => { const [sem, items] = PE[g]; items.forEach(([code, name]) => list.push(C(sem, code, name, 3, 0, 0, 0, 3, g))); });
  // M/H/R (VAC) slot hours per week from the scheme: S3-S5 4 h, S6-S7 3 h
  const mhrHours = { 3: 4, 4: 4, 5: 4, 6: 3, 7: 3 };
  return { list, mhrHours, source: 'KTU B.Tech CSE 2024 scheme curriculum' };
})();
