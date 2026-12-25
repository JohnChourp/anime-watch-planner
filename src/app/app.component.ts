import { Component, inject } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular';

import { AuthService } from './core/auth/auth.service';
import { followSystemTheme } from './core/system-bars';
import { pageTransition } from './shared/page-transition';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  imports: [IonApp, IonRouterOutlet],
})
export class AppComponent {
  protected readonly pageTransition = pageTransition;

  constructor() {
    void inject(AuthService).start();
    followSystemTheme();
  }
}
