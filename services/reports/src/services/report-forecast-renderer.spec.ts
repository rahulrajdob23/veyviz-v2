import {reportForecastOwnerFixture} from './__fixtures__/report-forecast-owner.fixture';
import {createReportsServiceFixture,FIXED_FROM,FIXED_NOW} from './__fixtures__/reports-service.fixture';
import {adaptDailyDetectionForecast} from './report-forecast-owner-adapter';
import {renderDetectionForecast} from './report-forecast-renderer';
import {renderEnterpriseReportHtml} from './report-html.renderer';

it.each(['en', 'ar'])('explains aggregate forecast support in %s without pretending history is missing', locale => {
  const forecast = { ...adaptDailyDetectionForecast({ ...reportForecastOwnerFixture().input, history: undefined }), reason: 'aggregate_forecast_not_supported' };
  const html = renderDetectionForecast(forecast, locale);
  expect(html).toContain(locale === 'ar' ? 'لكل موقع على حدة' : 'one site at a time');
  expect(html).not.toContain('aggregate_forecast_not_supported');
  expect(html).not.toContain('backtest'); expect(html).not.toContain('<table>');
});

it('renders missing authority as unavailable without invented forecast rows',()=>{
  const forecast=adaptDailyDetectionForecast({...reportForecastOwnerFixture().input,history:undefined});
  const html=renderDetectionForecast(forecast,'en');
  expect(html).toContain('Forecast unavailable');expect(html).not.toContain('<table>');expect(html).not.toContain('history_owner_unavailable');
});
it('renders reviewed empirical ranges and escapes frozen owner correlation',()=>{
  const fixture=reportForecastOwnerFixture();
  const forecast=adaptDailyDetectionForecast({...fixture.input,allowSyntheticFixture:true});
  const html=renderDetectionForecast({...forecast,scope:{...forecast.scope,sourceRevision:'<img src=x onerror=alert(1)>'}},'en');
  expect(html).toContain('Expected detections');expect(html).toContain('Four held-out observations per horizon cannot establish 90% coverage');expect(html).toContain('&lt;img');expect(html).not.toContain('<img');
  expect(renderDetectionForecast(forecast,'ar')).toContain('توقعات عدد الرصد اليومي');
});
it('preserves approved fixture forecast evidence through the actual enterprise renderer',async()=>{
  const previous=process.env.REPORTS_INCIDENT_SOURCE_MODE;process.env.REPORTS_INCIDENT_SOURCE_MODE='legacy';
  try{
    const {service}=createReportsServiceFixture();
    const data=await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,{tenantId:'tenant-1',site:'site-a',from:new Date(FIXED_FROM).toISOString(),to:new Date(FIXED_NOW).toISOString(),generatedAt:new Date(FIXED_NOW).toISOString(),timezone:'UTC',locale:'en'});
    const forecast=adaptDailyDetectionForecast({...reportForecastOwnerFixture().input,allowSyntheticFixture:true});
    const html=renderEnterpriseReportHtml({data:{...data,forecast}});
    expect(html).toContain('Outlook');expect(html).toContain('Empirical range');
    const format=(value:number)=>new Intl.NumberFormat('en-US',{maximumFractionDigits:0}).format(value);
    for(const row of forecast.forecast){expect(html).toContain(row.day);expect(html).toContain(format(row.point));expect(html).toContain(`${format(row.lower)} – ${format(row.upper)}`);}
    expect(html).toContain(forecast.quality.demonstratedGain?'Recent testing showed an accuracy gain over the simple baselines.':'Recent testing did not establish an accuracy gain over the simple baselines.');
    expect(html).toContain('Ranges are estimated from historical errors and are not guaranteed.');
    expect(html).not.toContain('alerts.incidents.changes.page.v2@168');
  }finally{if(previous===undefined)delete process.env.REPORTS_INCIDENT_SOURCE_MODE;else process.env.REPORTS_INCIDENT_SOURCE_MODE=previous;}
});
