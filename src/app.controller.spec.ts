import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  it('answers the health check', () => {
    const controller = new AppController(new AppService(), null, null, null, null, null);
    expect(controller.getHello()).toBe(new AppService().getHello());
  });
});
