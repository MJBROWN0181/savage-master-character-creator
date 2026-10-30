const deployment='striped-jaguar-856';
if(!process.env.CONVEX_DEPLOY_KEY?.startsWith('prod:'+deployment+'|'))throw new Error('Production backend target mismatch; deployment stopped.');
if(process.env.VITE_CONVEX_URL!=='https://striped-jaguar-856.convex.cloud')throw new Error('Production frontend backend URL mismatch; deployment stopped.');
console.log('Production backend target and frontend URL verified.');
